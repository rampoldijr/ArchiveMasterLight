// Tests for electron/ollamaInference.cjs — minimal local inference (POST /api/generate).
// Hermetic: local mock HTTP server + AbortController. No Ollama required.

const http = require('http');
const { inferOllama } = require('../ollamaInference.cjs');

function startServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ url: `http://127.0.0.1:${port}`, server });
    });
  });
}

function closeServer(server) {
  return new Promise((resolve) => {
    try { if (typeof server.closeAllConnections === 'function') server.closeAllConnections(); } catch {}
    server.close(() => resolve());
  });
}

async function unusedUrl() {
  const s = await startServer(() => {});
  const url = s.url;
  await closeServer(s.server);
  return url;
}

// Ollama-like /api/generate responder.
function generateHandler(res, { status = 200, body } = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(body !== undefined ? body : JSON.stringify({ model: 'x', response: 'The files differ.', done: true }));
}

describe('ollama inference — inferOllama', () => {
  it('returns the model response on success', async () => {
    const s = await startServer((req, res) => generateHandler(res));
    try {
      const r = await inferOllama({ model: 'm', prompt: 'p', endpoints: [s.url], timeoutMs: 1000 });
      expect(r).toEqual({ ok: true, text: 'The files differ.', error: null });
    } finally { await closeServer(s.server); }
  });

  it('rejects an empty model name', async () => {
    const s = await startServer((req, res) => generateHandler(res));
    try {
      const r = await inferOllama({ model: '  ', prompt: 'p', endpoints: [s.url], timeoutMs: 1000 });
      expect(r.ok).toBe(false);
      expect(r.error).toBe('invalid-model');
    } finally { await closeServer(s.server); }
  });

  it('rejects an empty prompt', async () => {
    const s = await startServer((req, res) => generateHandler(res));
    try {
      const r = await inferOllama({ model: 'm', prompt: '', endpoints: [s.url], timeoutMs: 1000 });
      expect(r.ok).toBe(false);
      expect(r.error).toBe('invalid-prompt');
    } finally { await closeServer(s.server); }
  });

  it('rejects an oversized prompt (no silent truncation)', async () => {
    const { MAX_PROMPT_BYTES } = require('../ollamaInference.cjs');
    const s = await startServer((req, res) => generateHandler(res));
    try {
      const r = await inferOllama({ model: 'm', prompt: 'x'.repeat(MAX_PROMPT_BYTES + 1), endpoints: [s.url], timeoutMs: 1000 });
      expect(r.ok).toBe(false);
      expect(r.error).toBe('input-too-large');
    } finally { await closeServer(s.server); }
  });

  it('rejects an oversized response (no silent truncation)', async () => {
    const { MAX_RESPONSE_BYTES } = require('../ollamaInference.cjs');
    const big = 'y'.repeat(MAX_RESPONSE_BYTES + 1);
    const s = await startServer((req, res) => generateHandler(res, { status: 200, body: JSON.stringify({ response: big, done: true }) }));
    try {
      const r = await inferOllama({ model: 'm', prompt: 'p', endpoints: [s.url], timeoutMs: 1000 });
      expect(r.ok).toBe(false);
      expect(r.error).toBe('output-too-large');
    } finally { await closeServer(s.server); }
  });

  it('reports model-not-found on 404', async () => {
    const s = await startServer((req, res) => generateHandler(res, { status: 404, body: JSON.stringify({ error: 'model not found' }) }));
    try {
      const r = await inferOllama({ model: 'ghost', prompt: 'p', endpoints: [s.url], timeoutMs: 1000 });
      expect(r.ok).toBe(false);
      expect(r.error).toBe('model-not-found');
    } finally { await closeServer(s.server); }
  });

  it('reports malformed-response on non-JSON body', async () => {
    const s = await startServer((req, res) => generateHandler(res, { status: 200, body: 'not-json' }));
    try {
      const r = await inferOllama({ model: 'm', prompt: 'p', endpoints: [s.url], timeoutMs: 1000 });
      expect(r.ok).toBe(false);
      expect(r.error).toBe('malformed-response');
    } finally { await closeServer(s.server); }
  });

  it('reports malformed-response when the response field is missing', async () => {
    const s = await startServer((req, res) => generateHandler(res, { status: 200, body: JSON.stringify({ done: true }) }));
    try {
      const r = await inferOllama({ model: 'm', prompt: 'p', endpoints: [s.url], timeoutMs: 1000 });
      expect(r.ok).toBe(false);
      expect(r.error).toBe('malformed-response');
    } finally { await closeServer(s.server); }
  });

  it('reports empty-response on an empty response field', async () => {
    const s = await startServer((req, res) => generateHandler(res, { status: 200, body: JSON.stringify({ response: '  ', done: true }) }));
    try {
      const r = await inferOllama({ model: 'm', prompt: 'p', endpoints: [s.url], timeoutMs: 1000 });
      expect(r.ok).toBe(false);
      expect(r.error).toBe('empty-response');
    } finally { await closeServer(s.server); }
  });

  it('reports connection failure for an unreachable endpoint', async () => {
    const dead = await unusedUrl();
    const r = await inferOllama({ model: 'm', prompt: 'p', endpoints: [dead], timeoutMs: 500 });
    expect(r.ok).toBe(false);
    expect(r.error).toBeTruthy();
    expect(r.text).toBeNull();
  });

  it('falls back to the next endpoint', async () => {
    const dead = await unusedUrl();
    const s = await startServer((req, res) => generateHandler(res));
    try {
      const r = await inferOllama({ model: 'm', prompt: 'p', endpoints: [dead, s.url], timeoutMs: 1000 });
      expect(r.ok).toBe(true);
      expect(r.text).toBe('The files differ.');
    } finally { await closeServer(s.server); }
  });

  it('honors cancellation via AbortSignal', async () => {
    let received = false;
    const s = await startServer((req, res) => {
      received = true;
      // Never respond — simulate a long-running request that is aborted.
    });
    const controller = new AbortController();
    const pending = inferOllama({ model: 'm', prompt: 'p', endpoints: [s.url], timeoutMs: 5000, signal: controller.signal });
    await new Promise((r) => setTimeout(r, 20));
    controller.abort();
    const r = await pending;
    try {
      expect(received).toBe(true);
      expect(r.ok).toBe(false);
      expect(r.error).toBe('aborted');
    } finally { await closeServer(s.server); }
  });

  it('never exposes raw Ollama objects (result is strictly controlled)', async () => {
    const s = await startServer((req, res) => generateHandler(res, { status: 200, body: JSON.stringify({ response: 'ok', extra: 'leak', model: 'm', done: true }) }));
    try {
      const r = await inferOllama({ model: 'm', prompt: 'p', endpoints: [s.url], timeoutMs: 1000 });
      expect(r).toEqual({ ok: true, text: 'ok', error: null });
    } finally { await closeServer(s.server); }
  });
});
