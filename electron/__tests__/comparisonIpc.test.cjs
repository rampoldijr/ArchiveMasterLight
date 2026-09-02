// Tests for files:readText and files:dataUrl IPC handler logic
// Uses global describe/it/expect (vitest.config.ts globals: true)

const fs = require('fs/promises');
const path = require('path');
const os = require('os');

// ─── Replicate handler logic for testing (same code as main.cjs) ──

const MAX_COMPARISON_TEXT_BYTES = 512 * 1024;

async function handleReadText(filePath) {
  if (!filePath || typeof filePath !== 'string') return { ok: false, error: 'Invalid path.' };
  try {
    const st = await fs.stat(filePath);
    if (!st.isFile()) return { ok: false, error: 'Not a file.' };
    if (st.size > MAX_COMPARISON_TEXT_BYTES) return { ok: false, error: `File exceeds maximum size (${Math.round(MAX_COMPARISON_TEXT_BYTES / 1024)} KB).` };
    const content = await fs.readFile(filePath, 'utf8');
    return { ok: true, content };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Cannot read file.' };
  }
}

async function handleDataUrl(filePath) {
  if (!filePath || typeof filePath !== 'string') return { ok: false, dataUrl: '', error: 'Invalid path.' };
  try {
    const st = await fs.stat(filePath);
    if (!st.isFile()) return { ok: false, dataUrl: '', error: 'Not a file.' };
    const buf = await fs.readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    const mimeMap = {
      '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
      '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml',
      '.bmp': 'image/bmp', '.pdf': 'application/pdf',
    };
    const mime = mimeMap[ext] || 'application/octet-stream';
    return { ok: true, dataUrl: `data:${mime};base64,${buf.toString('base64')}` };
  } catch (err) {
    return { ok: false, dataUrl: '', error: err instanceof Error ? err.message : 'Cannot read file.' };
  }
}

// ─── Test helpers ──

let tmpDir;
let tmpFile;
let tmpImage;

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'am-compare-test-'));
  tmpFile = path.join(tmpDir, 'test.txt');
  await fs.writeFile(tmpFile, 'Hello, World!\nLine two.\n', 'utf8');
  tmpImage = path.join(tmpDir, 'test.png');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  await fs.writeFile(tmpImage, png);
});

afterEach(async () => {
  try { await fs.rm(tmpDir, { recursive: true, force: true }); } catch {}
});

// ─── readText tests ──

describe('comparison IPC — files:readText', () => {
  it('reads text file successfully', async () => {
    const result = await handleReadText(tmpFile);
    expect(result.ok).toBe(true);
    expect(result.content).toBe('Hello, World!\nLine two.\n');
  });

  it('returns error for missing file', async () => {
    const result = await handleReadText(path.join(tmpDir, 'nonexistent.txt'));
    expect(result.ok).toBe(false);
    expect(result.error).toBeTruthy();
  });

  it('rejects directories', async () => {
    const result = await handleReadText(tmpDir);
    expect(result.ok).toBe(false);
    expect(result.error).toBe('Not a file.');
  });

  it('rejects null path', async () => {
    const result = await handleReadText(null);
    expect(result.ok).toBe(false);
    expect(result.error).toBe('Invalid path.');
  });

  it('rejects undefined path', async () => {
    const result = await handleReadText(undefined);
    expect(result.ok).toBe(false);
    expect(result.error).toBe('Invalid path.');
  });

  it('rejects empty string path', async () => {
    const result = await handleReadText('');
    expect(result.ok).toBe(false);
    expect(result.error).toBe('Invalid path.');
  });
});

// ─── dataUrl tests ──

describe('comparison IPC — files:dataUrl', () => {
  it('reads PNG file as image/png data URL', async () => {
    const result = await handleDataUrl(tmpImage);
    expect(result.ok).toBe(true);
    expect(result.dataUrl).toMatch(/^data:image\/png;base64,/);
  });

  it('reads TXT file as octet-stream data URL', async () => {
    const result = await handleDataUrl(tmpFile);
    expect(result.ok).toBe(true);
    expect(result.dataUrl).toMatch(/^data:application\/octet-stream;base64,/);
  });

  it('returns error for missing file', async () => {
    const result = await handleDataUrl(path.join(tmpDir, 'nope.png'));
    expect(result.ok).toBe(false);
    expect(result.error).toBeTruthy();
    expect(result.dataUrl).toBe('');
  });

  it('rejects directories', async () => {
    const result = await handleDataUrl(tmpDir);
    expect(result.ok).toBe(false);
    expect(result.error).toBe('Not a file.');
    expect(result.dataUrl).toBe('');
  });

  it('handles .jpg extension as image/jpeg', async () => {
    const jpgPath = path.join(tmpDir, 'fake.jpg');
    await fs.writeFile(jpgPath, Buffer.from([0xff, 0xd8, 0xff]));
    const result = await handleDataUrl(jpgPath);
    expect(result.ok).toBe(true);
    expect(result.dataUrl).toMatch(/^data:image\/jpeg;base64,/);
  });

  it('handles .pdf extension as application/pdf', async () => {
    const pdfPath = path.join(tmpDir, 'fake.pdf');
    await fs.writeFile(pdfPath, '%PDF-1.4');
    const result = await handleDataUrl(pdfPath);
    expect(result.ok).toBe(true);
    expect(result.dataUrl).toMatch(/^data:application\/pdf;base64,/);
  });
});
