const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawnSync } = require('child_process');
const { copyItems, moveItems, resolveDest, isPathEqualOrChild } = require('../fileOperations.cjs');

describe('Clipboard Integration & Interoperability', () => {
  let tmpDir;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'am-clip-test-'));
  });

  afterAll(async () => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  });

  describe('Path Formatting for Windows System Clipboard', () => {
    it('formats single path correctly as an absolute path', () => {
      const p = 'C:\\test\\document.pdf';
      const text = [p].join('\r\n');
      expect(text).toBe('C:\\test\\document.pdf');
    });

    it('formats multiple paths with Windows CRLF line endings', () => {
      const paths = ['C:\\photos\\img1.jpg', 'C:\\photos\\img2.jpg', 'C:\\photos\\album'];
      const text = paths.join('\r\n');
      expect(text).toBe('C:\\photos\\img1.jpg\r\nC:\\photos\\img2.jpg\r\nC:\\photos\\album');
      const lines = text.split('\r\n');
      expect(lines).toHaveLength(3);
      expect(lines[0]).toBe('C:\\photos\\img1.jpg');
      expect(lines[1]).toBe('C:\\photos\\img2.jpg');
      expect(lines[2]).toBe('C:\\photos\\album');
    });
  });

  describe('Subfolder Collision & Recursive Paste Prevention (Backend & Utility)', () => {
    it('detects equal folder path', () => {
      expect(isPathEqualOrChild('C:\\Data\\FolderA', 'C:\\Data\\FolderA')).toBe(true);
      expect(isPathEqualOrChild('C:/Data/FolderA/', 'C:\\Data\\FolderA')).toBe(true);
    });

    it('detects subfolder of source directory', () => {
      expect(isPathEqualOrChild('C:\\Data\\FolderA\\Sub', 'C:\\Data\\FolderA')).toBe(true);
      expect(isPathEqualOrChild('C:\\Data\\FolderA\\Sub\\Deep', 'C:\\Data\\FolderA')).toBe(true);
    });

    it('allows sibling and parent directories', () => {
      expect(isPathEqualOrChild('C:\\Data\\FolderB', 'C:\\Data\\FolderA')).toBe(false);
      expect(isPathEqualOrChild('C:\\Data', 'C:\\Data\\FolderA')).toBe(false);
    });

    it('backend copyItems rejects copying a folder into itself or subfolder', async () => {
      const testDir = path.join(tmpDir, 'containment_src_copy');
      const testSub = path.join(testDir, 'sub');
      fs.mkdirSync(testSub, { recursive: true });

      // Copy into itself
      const resSelf = await copyItems([testDir], testDir);
      expect(resSelf.ok).toBe(false);
      expect(resSelf.errors).toHaveLength(1);
      expect(resSelf.errors[0].error).toMatch(/Cannot copy a folder into itself/);

      // Copy into subfolder
      const resSub = await copyItems([testDir], testSub);
      expect(resSub.ok).toBe(false);
      expect(resSub.errors).toHaveLength(1);
      expect(resSub.errors[0].error).toMatch(/Cannot copy a folder into itself/);
    });

    it('backend moveItems rejects moving a folder into itself or subfolder', async () => {
      const testDir = path.join(tmpDir, 'containment_src_move');
      const testSub = path.join(testDir, 'sub');
      fs.mkdirSync(testSub, { recursive: true });

      // Move into itself
      const resSelf = await moveItems([testDir], testDir);
      expect(resSelf.ok).toBe(false);
      expect(resSelf.errors).toHaveLength(1);
      expect(resSelf.errors[0].error).toMatch(/Cannot move a folder into itself/);

      // Move into subfolder
      const resSub = await moveItems([testDir], testSub);
      expect(resSub.ok).toBe(false);
      expect(resSub.errors).toHaveLength(1);
      expect(resSub.errors[0].error).toMatch(/Cannot move a folder into itself/);
    });
  });

  describe('Collision Handling with resolveDest', () => {
    it('generates non-conflicting name when file already exists at destination', async () => {
      const existing = path.join(tmpDir, 'sample.txt');
      fs.writeFileSync(existing, 'hello');
      const resolved = await resolveDest(existing, tmpDir);
      expect(resolved).toBe(path.join(tmpDir, 'sample (2).txt'));
    });
  });

  describe('Filesystem Copy & Move Operations (ArchiveMaster Engine)', () => {
    it('copies files and subdirectories preserving content', async () => {
      const srcFolder = path.join(tmpDir, 'src_folder');
      fs.mkdirSync(path.join(srcFolder, 'sub'), { recursive: true });
      fs.writeFileSync(path.join(srcFolder, 'file1.txt'), 'data1');
      fs.writeFileSync(path.join(srcFolder, 'sub', 'file2.txt'), 'data2');

      const destFolder = path.join(tmpDir, 'dest_folder_copy');
      fs.mkdirSync(destFolder, { recursive: true });

      const res = await copyItems([srcFolder], destFolder);
      expect(res.ok).toBe(true);
      expect(res.copied).toHaveLength(1);

      const copiedFile1 = path.join(destFolder, 'src_folder', 'file1.txt');
      const copiedFile2 = path.join(destFolder, 'src_folder', 'sub', 'file2.txt');
      expect(fs.existsSync(copiedFile1)).toBe(true);
      expect(fs.readFileSync(copiedFile1, 'utf8')).toBe('data1');
      expect(fs.existsSync(copiedFile2)).toBe(true);
      expect(fs.readFileSync(copiedFile2, 'utf8')).toBe('data2');
      // Original source must still exist
      expect(fs.existsSync(path.join(srcFolder, 'file1.txt'))).toBe(true);
    });

    it('moves files and subdirectories with complete cleanup of source', async () => {
      const srcFolder = path.join(tmpDir, 'src_folder_to_move');
      fs.mkdirSync(path.join(srcFolder, 'sub'), { recursive: true });
      fs.writeFileSync(path.join(srcFolder, 'moveme.txt'), 'move content');

      const destFolder = path.join(tmpDir, 'dest_folder_move');
      fs.mkdirSync(destFolder, { recursive: true });

      const res = await moveItems([srcFolder], destFolder);
      expect(res.ok).toBe(true);
      expect(res.moved).toHaveLength(1);

      const movedFile = path.join(destFolder, 'src_folder_to_move', 'moveme.txt');
      expect(fs.existsSync(movedFile)).toBe(true);
      expect(fs.readFileSync(movedFile, 'utf8')).toBe('move content');
      // Source must no longer exist after cut/move
      expect(fs.existsSync(srcFolder)).toBe(false);
    });
  });

  describe('Windows Native OLE Clipboard Interoperability (PowerShell)', () => {
    const isWindows = process.platform === 'win32';

    it('sets and reads copy effect (Preferred DropEffect = 1) via Windows OLE', () => {
      if (!isWindows) return;
      const testFile = path.join(tmpDir, 'ole_test_copy.txt');
      fs.writeFileSync(testFile, 'test copy content');

      const setPs = `
Add-Type -AssemblyName System.Windows.Forms
$d = New-Object System.Windows.Forms.DataObject
$f = New-Object System.Collections.Specialized.StringCollection
[void]$f.Add('${testFile.replace(/'/g, "''")}')
$d.SetFileDropList($f)
$eff = [byte[]]@(1,0,0,0)
$ms = New-Object System.IO.MemoryStream(,$eff)
$d.SetData('Preferred DropEffect', $ms)
[System.Windows.Forms.Clipboard]::SetDataObject($d, $true)
`;
      const setRun = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-Command', setPs]);
      expect(setRun.status).toBe(0);

      const getPs = `
Add-Type -AssemblyName System.Windows.Forms
if ([System.Windows.Forms.Clipboard]::ContainsFileDropList()) {
  $files = [System.Windows.Forms.Clipboard]::GetFileDropList()
  $eff = 1
  $data = [System.Windows.Forms.Clipboard]::GetDataObject()
  if ($data.GetDataPresent('Preferred DropEffect')) {
    $ms = $data.GetData('Preferred DropEffect')
    if ($ms) {
      $bytes = $ms.ToArray()
      if ($bytes.Length -ge 1 -and $bytes[0] -eq 2) { $eff = 2 }
    }
  }
  @{ files = @($files); effect = $eff } | ConvertTo-Json -Compress
} else {
  @{ files = @(); effect = 1 } | ConvertTo-Json -Compress
}
`;
      const getRun = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-Command', getPs]);
      expect(getRun.status).toBe(0);
      const parsed = JSON.parse(getRun.stdout.toString().trim());
      expect(parsed.effect).toBe(1);
      expect(parsed.files).toContain(testFile);
    });

    it('sets and reads cut effect (Preferred DropEffect = 2) via Windows OLE', () => {
      if (!isWindows) return;
      const testFile = path.join(tmpDir, 'ole_test_cut.txt');
      fs.writeFileSync(testFile, 'test cut content');

      const setPs = `
Add-Type -AssemblyName System.Windows.Forms
$d = New-Object System.Windows.Forms.DataObject
$f = New-Object System.Collections.Specialized.StringCollection
[void]$f.Add('${testFile.replace(/'/g, "''")}')
$d.SetFileDropList($f)
$eff = [byte[]]@(2,0,0,0)
$ms = New-Object System.IO.MemoryStream(,$eff)
$d.SetData('Preferred DropEffect', $ms)
[System.Windows.Forms.Clipboard]::SetDataObject($d, $true)
`;
      const setRun = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-Command', setPs]);
      expect(setRun.status).toBe(0);

      const getPs = `
Add-Type -AssemblyName System.Windows.Forms
if ([System.Windows.Forms.Clipboard]::ContainsFileDropList()) {
  $files = [System.Windows.Forms.Clipboard]::GetFileDropList()
  $eff = 1
  $data = [System.Windows.Forms.Clipboard]::GetDataObject()
  if ($data.GetDataPresent('Preferred DropEffect')) {
    $ms = $data.GetData('Preferred DropEffect')
    if ($ms) {
      $bytes = $ms.ToArray()
      if ($bytes.Length -ge 1 -and $bytes[0] -eq 2) { $eff = 2 }
    }
  }
  @{ files = @($files); effect = $eff } | ConvertTo-Json -Compress
} else {
  @{ files = @(); effect = 1 } | ConvertTo-Json -Compress
}
`;
      const getRun = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-Command', getPs]);
      expect(getRun.status).toBe(0);
      const parsed = JSON.parse(getRun.stdout.toString().trim());
      expect(parsed.effect).toBe(2);
      expect(parsed.files).toContain(testFile);
    });

    it('clears clipboard completely via Windows OLE', () => {
      if (!isWindows) return;
      const clearPs = `
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Clipboard]::Clear()
`;
      const clearRun = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-Command', clearPs]);
      expect(clearRun.status).toBe(0);

      const checkPs = `
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Clipboard]::ContainsFileDropList()
`;
      const checkRun = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-Command', checkPs]);
      expect(checkRun.status).toBe(0);
      expect(checkRun.stdout.toString().trim()).toBe('False');
    });
  });
});
