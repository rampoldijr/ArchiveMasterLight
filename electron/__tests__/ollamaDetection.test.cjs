// Tests for electron/ollamaDetection.cjs — runtime detection logic.
// Hermetic: uses a local HTTP server + injected binary probe. No Ollama
// installation or network access required.
// Uses global describe/it/expect (vitest.config.ts globals: true).

const http = require('http');
const { detectOllama, parseOllamaVersion, normalizeModel } = require('../ollamaDetection.cjs');

// ─── Helpers ──

function startServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      handler(req, res);
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        url: `http://127.0.0.1:${port}`,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

async function unusedUrl() {
  const s = await startServer(() => {});
  const url = s.url;
  await s.close();
  return url;
}

function ollamaHandler(req, res, { version = '0.5.7', tagsStatus = 200, tagsBody } = {}) {
  if (req.url === '/api/version') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ version }));
    return;
  }
  if (req.url === '/api/tags') {
    res.writeHead(tagsStatus, { 'Content-Type': 'application/json' });
    res.end(tagsBody !== undefined ? tagsBody : JSON.stringify({
      models: [
        { name: 'llama3:8b', digest: 'sha256:abc', size: 4661, modified_at: '2024-01-01T00:00:00Z' },
        { name: 'nomic-embed-text', size: '274' },
      ],
    }));
    return;
  }
  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end('{}');
}

// ─── parseOllamaVersion ──

describe('ollama detection — parseOllamaVersion', () => {
  it('parses "ollama version is 0.5.7"', () => {
    expect(parseOllamaVersion('ollama version is 0.5.7')).toBe('0.5.7');
  });

  it('parses a bare version string', () => {
    expect(parseOllamaVersion('0.5.7')).toBe('0.5.7');
  });

  it('parses a pre-release version', () => {
    expect(parseOllamaVersion('ollama version is 0.5.8-rc1')).toBe('0.5.8-rc1');
  });

  it('returns null for unparseable text', () => {
    expect(parseOllamaVersion('no version here')).toBeNull();
  });

  it('returns null for non-string', () => {
    expect(parseOllamaVersion(null)).toBeNull();
  });
});

// ─── normalizeModel ──

describe('ollama detection — normalizeModel', () => {
  it('maps a full model entry', () => {
    expect(normalizeModel({ name: 'llama3:8b', digest: 'sha256:abc', size: 4661, modified_at: '2024-01-01T00:00:00Z' }))
      .toEqual({ name: 'llama3:8b', digest: 'sha256:abc', size: 4661, modifiedAt: '2024-01-01T00:00:00Z' });
  });

  it('nulls unknown fields', () => {
    expect(normalizeModel({ name: 'x' }))
      .toEqual({ name: 'x', digest: null, size: null, modifiedAt: null });
  });

  it('handles missing name', () => {
    expect(normalizeModel({}).name).toBe('');
  });
});

// ─── detectOllama ──

describe('ollama detection — detectOllama', () => {
  it('reports healthy when version + model list respond', async () => {
    const s = await startServer((req, res) => ollamaHandler(req, res));
    try {
      const r = await detectOllama({ endpoints: [s.url], timeoutMs: 1000, probeBinary: () => ({ found: false }) });
      expect(r.available).toBe(true);
      expect(r.installed).toBe(true);
      expect(r.version).toBe('0.5.7');
      expect(r.endpoint).toBe(s.url);
      expect(r.httpStatus).toBe(200);
      expect(r.health).toBe('healthy');
      expect(r.modelsAvailable).toBe(true);
      expect(r.modelCount).toBe(2);
      expect(r.models[0].name).toBe('llama3:8b');
      expect(r.models[0].size).toBe(4661);
      expect(r.models[1].size).toBe(274);
      expect(r.error).toBeNull();
    } finally {
      await s.close();
    }
  });

  it('reports degraded when reachable but model list fails', async () => {
    const s = await startServer((req, res) => ollamaHandler(req, res, { tagsStatus: 500 }));
    try {
      const r = await detectOllama({ endpoints: [s.url], timeoutMs: 1000, probeBinary: () => ({ found: false }) });
      expect(r.available).toBe(true);
      expect(r.version).toBe('0.5.7');
      expect(r.health).toBe('degraded');
      expect(r.modelsAvailable).toBe(false);
      expect(r.modelCount).toBe(0);
      expect(r.error).toMatch(/HTTP 500|model/);
    } finally {
      await s.close();
    }
  });

  it('falls back to the next endpoint when the first is unreachable', async () => {
    const dead = await unusedUrl();
    const s = await startServer((req, res) => ollamaHandler(req, res));
    try {
      const r = await detectOllama({ endpoints: [dead, s.url], timeoutMs: 1000, probeBinary: () => ({ found: false }) });
      expect(r.available).toBe(true);
      expect(r.endpoint).toBe(s.url);
      expect(r.health).toBe('healthy');
    } finally {
      await s.close();
    }
  });

  it('reports unavailable (not installed) when unreachable and no binary', async () => {
    const dead = await unusedUrl();
    const r = await detectOllama({ endpoints: [dead], timeoutMs: 500, probeBinary: () => ({ found: false }) });
    expect(r.available).toBe(false);
    expect(r.installed).toBe(false);
    expect(r.version).toBeNull();
    expect(r.endpoint).toBeNull();
    expect(r.health).toBe('unavailable');
    expect(r.modelCount).toBe(0);
    expect(r.error).toBe('not-installed');
    expect(r.message).toMatch(/not installed/i);
  });

  it('reports unavailable (not running) when unreachable but binary found', async () => {
    const dead = await unusedUrl();
    const r = await detectOllama({ endpoints: [dead], timeoutMs: 500, probeBinary: () => ({ found: true, version: '0.5.7' }) });
    expect(r.available).toBe(false);
    expect(r.installed).toBe(true);
    expect(r.health).toBe('unavailable');
    expect(r.error).toBe('not-running');
    expect(r.message).toMatch(/installed but not running/i);
  });

  it('reports unavailable (unknown) when the probe errors unexpectedly', async () => {
    const dead = await unusedUrl();
    const r = await detectOllama({ endpoints: [dead], timeoutMs: 500, probeBinary: () => ({ found: false, error: 'EACCES' }) });
    expect(r.available).toBe(false);
    expect(r.installed).toBeNull();
    expect(r.health).toBe('unavailable');
    expect(r.error).toBe('unknown');
  });

  it('uses default endpoints when none supplied', async () => {
    // Without Ollama on localhost:11434 this must resolve to unavailable, never throw.
    const r = await detectOllama({ timeoutMs: 300, probeBinary: () => ({ found: false }) });
    expect(r.available).toBe(false);
    expect(r.health).toBe('unavailable');
    expect(r.endpointsProbed).toContain('http://127.0.0.1:11434');
  });
});
