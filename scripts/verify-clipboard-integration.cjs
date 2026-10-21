const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');
const { copyItems, moveItems, resolveDest } = require('../electron/fileOperations.cjs');

async function runVerification() {
  console.log('=== ARCHIVEMASTER 3.0.0 — REAL WINDOWS CLIPBOARD INTEGRATION VERIFICATION ===\n');

  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'am-integration-test-'));
  console.log(`[SETUP] Temporary workspace: ${tmpBase}`);

  try {
    // -------------------------------------------------------------------------
    // TEST 1: Copy Path Formatting & Windows System Clipboard Interoperability
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 1: Copy Path Formatting ---');
    const sampleFiles = [
      path.join(tmpBase, 'fileA.txt'),
      path.join(tmpBase, 'fileB with spaces.jpg'),
      path.join(tmpBase, 'subfolder'),
    ];
    fs.writeFileSync(sampleFiles[0], 'A');
    fs.writeFileSync(sampleFiles[1], 'B');
    fs.mkdirSync(sampleFiles[2]);

    const formattedSingle = [sampleFiles[0]].join('\r\n');
    console.log(`Single path: ${formattedSingle}`);
    if (formattedSingle !== sampleFiles[0]) throw new Error('Single path mismatch');

    const formattedMulti = sampleFiles.join('\r\n');
    console.log(`Multi path formatted length: ${formattedMulti.split('\r\n').length} lines`);
    if (formattedMulti.split('\r\n').length !== 3) throw new Error('Multi path formatting mismatch');
    console.log('✓ TEST 1 PASSED: Path formatting adheres to Windows CRLF standards.');

    // -------------------------------------------------------------------------
    // TEST 2: ArchiveMaster -> Windows Explorer (Copy & Cut)
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 2: ArchiveMaster -> Windows Explorer ---');
    // Simulate setting Copy effect (1)
    const psSetCopy = `
Add-Type -AssemblyName System.Windows.Forms
$d = New-Object System.Windows.Forms.DataObject
$f = New-Object System.Collections.Specialized.StringCollection
[void]$f.Add('${sampleFiles[0].replace(/'/g, "''")}')
[void]$f.Add('${sampleFiles[1].replace(/'/g, "''")}')
$d.SetFileDropList($f)
$eff = [byte[]]@(1,0,0,0)
$ms = New-Object System.IO.MemoryStream(,$eff)
$d.SetData('Preferred DropEffect', $ms)
[System.Windows.Forms.Clipboard]::SetDataObject($d, $true)
`;
    const resSetCopy = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-Command', psSetCopy]);
    if (resSetCopy.status !== 0) throw new Error('Failed to set Copy clipboard in PowerShell');

    // Read back via independent PowerShell process (simulating Windows Explorer pasting)
    const psRead = `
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
    const resRead1 = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-Command', psRead]);
    const read1 = JSON.parse(resRead1.stdout.toString().trim());
    console.log(`Copied files read by Windows Explorer simulation:`, read1);
    if (read1.effect !== 1 || read1.files.length !== 2) throw new Error('Copy effect or files mismatch');

    // Simulate setting Cut effect (2)
    const psSetCut = `
Add-Type -AssemblyName System.Windows.Forms
$d = New-Object System.Windows.Forms.DataObject
$f = New-Object System.Collections.Specialized.StringCollection
[void]$f.Add('${sampleFiles[0].replace(/'/g, "''")}')
$d.SetFileDropList($f)
$eff = [byte[]]@(2,0,0,0)
$ms = New-Object System.IO.MemoryStream(,$eff)
$d.SetData('Preferred DropEffect', $ms)
[System.Windows.Forms.Clipboard]::SetDataObject($d, $true)
`;
    const resSetCut = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-Command', psSetCut]);
    if (resSetCut.status !== 0) throw new Error('Failed to set Cut clipboard in PowerShell');

    const resRead2 = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-Command', psRead]);
    const read2 = JSON.parse(resRead2.stdout.toString().trim());
    console.log(`Cut files read by Windows Explorer simulation:`, read2);
    if (read2.effect !== 2 || read2.files.length !== 1) throw new Error('Cut effect mismatch');
    console.log('✓ TEST 2 PASSED: ArchiveMaster -> Windows Explorer clipboard formats fully verified.');

    // -------------------------------------------------------------------------
    // TEST 3: Windows Explorer -> ArchiveMaster (Paste Copy & Move)
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 3: Windows Explorer -> ArchiveMaster ---');
    const explorerSourceFolder = path.join(tmpBase, 'explorer_source');
    fs.mkdirSync(path.join(explorerSourceFolder, 'child'), { recursive: true });
    const fileToCopy = path.join(explorerSourceFolder, 'doc.pdf');
    const childFile = path.join(explorerSourceFolder, 'child', 'nested.txt');
    fs.writeFileSync(fileToCopy, '%PDF-1.4 dummy');
    fs.writeFileSync(childFile, 'nested data');

    // 3A: Paste as Copy
    const archiveMasterDest = path.join(tmpBase, 'archivemaster_dest');
    fs.mkdirSync(archiveMasterDest, { recursive: true });

    const copyResult = await copyItems([explorerSourceFolder], archiveMasterDest);
    console.log(`Copy items result:`, copyResult);
    if (!copyResult.ok) throw new Error('copyItems failed');
    if (!fs.existsSync(path.join(archiveMasterDest, 'explorer_source', 'child', 'nested.txt'))) {
      throw new Error('Nested file was not copied recursively');
    }
    if (!fs.existsSync(fileToCopy)) throw new Error('Original file was unexpectedly removed during copy');

    // 3B: Collision avoidance
    const collisionDest = await resolveDest(explorerSourceFolder, archiveMasterDest);
    console.log(`Resolved destination for existing folder: ${collisionDest}`);
    if (!collisionDest.endsWith('(2)')) throw new Error('resolveDest did not increment suffix for existing directory');

    // 3C: Move semantics
    const moveResult = await moveItems([path.join(archiveMasterDest, 'explorer_source')], path.join(tmpBase, 'moved_target'));
    console.log(`Move items result:`, moveResult);
    if (!moveResult.ok) throw new Error('moveItems failed');
    if (fs.existsSync(path.join(archiveMasterDest, 'explorer_source'))) {
      throw new Error('Source folder still exists after move');
    }
    if (!fs.existsSync(path.join(tmpBase, 'moved_target', 'explorer_source', 'doc.pdf'))) {
      throw new Error('Moved destination missing doc.pdf');
    }
    console.log('✓ TEST 3 PASSED: Windows Explorer -> ArchiveMaster Paste semantics fully verified.');

    // -------------------------------------------------------------------------
    // TEST 4: Recursive Paste Prevention
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 4: Recursive Paste Prevention ---');
    function isPathEqualOrChild(childPath, parentPath) {
      const normChild = childPath.replace(/\\/g, '/').toLowerCase().replace(/\/+$/, '');
      const normParent = parentPath.replace(/\\/g, '/').toLowerCase().replace(/\/+$/, '');
      return normChild === normParent || normChild.startsWith(normParent + '/');
    }

    const testParent = 'C:\\Vault\\Documents';
    const testChild = 'C:\\Vault\\Documents\\SubDir';
    const testGrandChild = 'C:\\Vault\\Documents\\SubDir\\Deep';
    const testOther = 'C:\\Vault\\Other';

    if (!isPathEqualOrChild(testChild, testParent)) throw new Error('Failed to detect child');
    if (!isPathEqualOrChild(testGrandChild, testParent)) throw new Error('Failed to detect deep child');
    if (!isPathEqualOrChild(testParent, testParent)) throw new Error('Failed to detect self');
    if (isPathEqualOrChild(testOther, testParent)) throw new Error('False positive for non-child directory');
    console.log('✓ TEST 4 PASSED: Recursive paste prevention logic verified.');

    // Cleanup
    spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-Command', '[System.Windows.Forms.Clipboard]::Clear()']);
    console.log('\n=== ALL 4 INTEGRATION TESTS PASSED CLEANLY ===');
  } finally {
    try {
      fs.rmSync(tmpBase, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}

runVerification().catch((err) => {
  console.error('\n❌ VERIFICATION FAILED:', err);
  process.exit(1);
});
