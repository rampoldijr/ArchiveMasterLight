// Tests for electron/ollamaModels.cjs — model discovery, metadata normalization,
// capability mapping, and the informational local-model registry.
// Hermetic: local HTTP server + injected binary probe. No Ollama required.
// Uses global describe/it/expect (vitest.config.ts globals: true).

const http = require('http');
const {
  discoverOllamaModels,
  normalizeLocalModel,
  mapCapabilities,
  LocalModelRegistry,
} = require('../ollamaModels.cjs');

// ─── Helpers ──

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

// Full Ollama mock: GET /api/version, GET /api/tags, POST /api/show.
// `tags` is an array of raw model entries; `showFor(name)` returns a show payload.
function ollamaHandler(req, res, { version = '0.5.7', tags = [], showFor = () => null, showStatus = 200, onRequest = () => {} }) {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const url = req.url.split('?')[0];
    onRequest(url);
    if (url === '/api/version') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ version }));
    } else if (url === '/api/tags') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ models: tags }));
    } else if (url === '/api/show') {
      let name = '';
      try { name = JSON.parse(body).name; } catch {}
      const payload = showFor(name);
      if (showStatus >= 200 && showStatus < 300) {
        res.writeHead(showStatus, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(payload || {}));
      } else {
        res.writeHead(showStatus, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'show failed' }));
      }
    } else {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end('{}');
    }
  });
}

const TAG_LLAMA = { name: 'llama3:8b', model: 'llama3:8b', size: 4661, digest: 'sha256:abc', modified_at: '2024-01-01T00:00:00Z' };
const TAG_EMBED = { name: 'nomic-embed-text', model: 'nomic-embed-text:latest', size: 274, digest: 'sha256:def' };

// ─── mapCapabilities ──

describe('ollama models — mapCapabilities', () => {
  it('marks all unknown when there is no metadata', () => {
    expect(mapCapabilities(null)).toEqual({ text: 'unknown', vision: 'unknown', embedding: 'unknown', toolUse: 'unknown' });
    expect(mapCapabilities({})).toEqual({ text: 'unknown', vision: 'unknown', embedding: 'unknown', toolUse: 'unknown' });
  });

  it('marks text verified when a chat template is present', () => {
    const c = mapCapabilities({ template: '{{ .System }} {{ .Prompt }}' });
    expect(c.text).toBe('verified');
    expect(c.vision).toBe('unknown');
  });

  it('marks vision verified only from explicit capabilities metadata', () => {
    expect(mapCapabilities({ capabilities: ['vision'] }).vision).toBe('verified');
    expect(mapCapabilities({ capabilities: ['VISION'] }).vision).toBe('verified');
  });

  it('marks embedding/tool-use verified only from explicit metadata', () => {
    expect(mapCapabilities({ capabilities: ['embedding'] }).embedding).toBe('verified');
    expect(mapCapabilities({ capabilities: ['tools'] }).toolUse).toBe('verified');
  });

  it('never derives a capability from the model name alone', () => {
    const show = { details: { family: 'llava' } }; // no template, no capabilities
    const c = mapCapabilities(show);
    expect(c.vision).toBe('unknown');
    expect(c.text).toBe('unknown');
  });
});

// ─── normalizeLocalModel ──

describe('ollama models — normalizeLocalModel', () => {
  it('maps full metadata', () => {
    const m = normalizeLocalModel(TAG_LLAMA, { template: 'x', details: { family: 'llama', parameter_size: '8.0B', quantization_level: 'Q4_K_M' }, capabilities: ['vision'] });
    expect(m.name).toBe('llama3:8b');
    expect(m.model).toBe('llama3:8b');
    expect(m.size).toBe(4661);
    expect(m.digest).toBe('sha256:abc');
    expect(m.modifiedAt).toBe('2024-01-01T00:00:00Z');
    expect(m.family).toBe('llama');
    expect(m.parameterSize).toBe('8.0B');
    expect(m.quantizationLevel).toBe('Q4_K_M');
    expect(m.capabilities.text).toBe('verified');
    expect(m.capabilities.vision).toBe('verified');
    expect(m.availability).toBe('available');
    expect(m.source).toBe('ollama');
  });

  it('nulls missing/unexpected fields without crashing', () => {
    const m = normalizeLocalModel({ name: 'x', size: 'not-a-number', extra: true }, null);
    expect(m.size).toBeNull();
    expect(m.digest).toBeNull();
    expect(m.modifiedAt).toBeNull();
    expect(m.family).toBeNull();
    expect(m.parameterSize).toBeNull();
    expect(m.quantizationLevel).toBeNull();
    expect(m.capabilities).toEqual({ text: 'unknown', vision: 'unknown', embedding: 'unknown', toolUse: 'unknown' });
  });

  it('handles a string size and a numeric string', () => {
    expect(normalizeLocalModel({ name: 'y', size: '1024' }, null).size).toBe(1024);
  });
});

// ─── LocalModelRegistry ──

describe('ollama models — LocalModelRegistry', () => {
  function mk(name, caps) {
    return { name, model: name, size: null, digest: null, modifiedAt: null, family: null, parameterSize: null, quantizationLevel: null, capabilities: caps, availability: 'available', source: 'ollama' };
  }
  const caps = (text, vision = 'unknown') => ({ text, vision, embedding: 'unknown', toolUse: 'unknown' });

  it('registers and queries models', () => {
    const r = new LocalModelRegistry();
    r.register(mk('a', caps('verified'))).register(mk('b', caps('unknown')));
    expect(r.size).toBe(2);
    expect(r.getModel('a').name).toBe('a');
    expect(r.getModel('missing')).toBeNull();
  });

  it('queries by capability (verified only by default)', () => {
    const r = new LocalModelRegistry();
    r.register(mk('a', caps('verified')));
    r.register(mk('b', caps('unknown')));
    expect(r.getModelsByCapability('text').map((m) => m.name)).toEqual(['a']);
  });

  it('last registration wins for a duplicate name', () => {
    const r = new LocalModelRegistry();
    r.register(mk('a', caps('unknown'))).register(mk('a', caps('verified')));
    expect(r.size).toBe(1);
    expect(r.getModel('a').capabilities.text).toBe('verified');
  });
});

// ─── discoverOllamaModels ──

describe('ollama models — discoverOllamaModels', () => {
  it('reports unavailable when the runtime is unreachable', async () => {
    const dead = await unusedUrl();
    const r = await discoverOllamaModels({ endpoints: [dead], timeoutMs: 400, probeBinary: () => ({ found: false }) });
    expect(r.ok).toBe(true);
    expect(r.available).toBe(false);
    expect(r.health).toBe('unavailable');
    expect(r.models).toEqual([]);
    expect(r.modelCount).toBe(0);
  });

  it('reports healthy with no models installed', async () => {
    const s = await startServer((req, res) => ollamaHandler(req, res, { tags: [] }));
    try {
      const r = await discoverOllamaModels({ endpoints: [s.url], timeoutMs: 1000, probeBinary: () => ({ found: false }) });
      expect(r.ok).toBe(true);
      expect(r.available).toBe(true);
      expect(r.health).toBe('healthy');
      expect(r.models).toEqual([]);
      expect(r.modelCount).toBe(0);
      expect(r.message).toMatch(/no models/i);
    } finally { await closeServer(s.server); }
  });

  it('discovers one model with metadata + capabilities', async () => {
    const s = await startServer((req, res) => ollamaHandler(req, res, {
      tags: [TAG_LLAMA],
      showFor: () => ({ template: '{{ .Prompt }}', details: { family: 'llama', parameter_size: '8.0B', quantization_level: 'Q4_K_M' }, capabilities: ['vision'] }),
    }));
    try {
      const r = await discoverOllamaModels({ endpoints: [s.url], timeoutMs: 1000, probeBinary: () => ({ found: false }) });
      expect(r.ok).toBe(true);
      expect(r.modelCount).toBe(1);
      expect(r.models[0].name).toBe('llama3:8b');
      expect(r.models[0].size).toBe(4661);
      expect(r.models[0].digest).toBe('sha256:abc');
      expect(r.models[0].modifiedAt).toBe('2024-01-01T00:00:00Z');
      expect(r.models[0].family).toBe('llama');
      expect(r.models[0].capabilities.text).toBe('verified');
      expect(r.models[0].capabilities.vision).toBe('verified');
      expect(r.metadataComplete).toBe(true);
    } finally { await closeServer(s.server); }
  });

  it('discovers multiple models without loss', async () => {
    const s = await startServer((req, res) => ollamaHandler(req, res, {
      tags: [TAG_LLAMA, TAG_EMBED],
      showFor: (name) => (name === 'nomic-embed-text' ? { details: { family: 'bert' } } : { template: 'x' }),
    }));
    try {
      const r = await discoverOllamaModels({ endpoints: [s.url], timeoutMs: 1000, probeBinary: () => ({ found: false }) });
      expect(r.modelCount).toBe(2);
      expect(r.models.map((m) => m.name)).toEqual(['llama3:8b', 'nomic-embed-text']);
      expect(r.models[1].family).toBe('bert');
      expect(r.models[1].capabilities.text).toBe('unknown');
    } finally { await closeServer(s.server); }
  });

  it('is deterministic for identical runtime responses', async () => {
    const make = () => startServer((req, res) => ollamaHandler(req, res, { tags: [TAG_LLAMA, TAG_EMBED], showFor: () => ({ template: 'x', details: { family: 'llama' } }) }));
    const a = await make();
    const b = await make();
    try {
      const ra = await discoverOllamaModels({ endpoints: [a.url], timeoutMs: 1000, probeBinary: () => ({ found: false }) });
      const rb = await discoverOllamaModels({ endpoints: [b.url], timeoutMs: 1000, probeBinary: () => ({ found: false }) });
      expect(ra.models).toEqual(rb.models);
    } finally { await closeServer(a.server); await closeServer(b.server); }
  });

  it('deduplicates duplicate tag entries (first wins)', async () => {
    const dup = { ...TAG_LLAMA, size: 1 }; // second entry with same name
    const s = await startServer((req, res) => ollamaHandler(req, res, {
      tags: [TAG_LLAMA, dup],
      showFor: () => ({ template: 'x' }),
    }));
    try {
      const r = await discoverOllamaModels({ endpoints: [s.url], timeoutMs: 1000, probeBinary: () => ({ found: false }) });
      expect(r.modelCount).toBe(1);
      expect(r.models[0].size).toBe(4661); // first occurrence preserved
    } finally { await closeServer(s.server); }
  });

  it('never derives a capability from the name alone (no false positives)', async () => {
    const named = { name: 'llava-vision-embed-tool', model: 'llava-vision-embed-tool', size: 10 };
    const s = await startServer((req, res) => ollamaHandler(req, res, { tags: [named], showFor: () => ({ details: { family: 'llava' } }) }));
    try {
      const r = await discoverOllamaModels({ endpoints: [s.url], timeoutMs: 1000, probeBinary: () => ({ found: false }) });
      expect(r.models[0].capabilities).toEqual({ text: 'unknown', vision: 'unknown', embedding: 'unknown', toolUse: 'unknown' });
    } finally { await closeServer(s.server); }
  });

  it('reports degraded when /api/tags fails', async () => {
    const s = await startServer((req, res) => {
      if (req.url.startsWith('/api/version')) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"version":"0.5.7"}'); }
      else { res.writeHead(500, { 'Content-Type': 'application/json' }); res.end('{"error":"boom"}'); }
    });
    try {
      const r = await discoverOllamaModels({ endpoints: [s.url], timeoutMs: 1000, probeBinary: () => ({ found: false }) });
      expect(r.ok).toBe(false);
      expect(r.available).toBe(true);
      expect(r.health).toBe('degraded');
      expect(r.models).toEqual([]);
      expect(r.error).toMatch(/HTTP 500/);
    } finally { await closeServer(s.server); }
  });

  it('tolerates malformed JSON in /api/tags', async () => {
    const s = await startServer((req, res) => {
      if (req.url.startsWith('/api/version')) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"version":"0.5.7"}'); }
      else { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('not-json'); }
    });
    try {
      const r = await discoverOllamaModels({ endpoints: [s.url], timeoutMs: 1000, probeBinary: () => ({ found: false }) });
      expect(r.ok).toBe(false);
      expect(r.health).toBe('degraded');
    } finally { await closeServer(s.server); }
  });

  it('preserves partial metadata when /api/show fails for some models', async () => {
    const s = await startServer((req, res) => ollamaHandler(req, res, {
      tags: [TAG_LLAMA, TAG_EMBED],
      showFor: (name) => (name === 'llama3:8b' ? { template: 'x' } : null),
      showStatus: 200,
    }));
    try {
      const r = await discoverOllamaModels({ endpoints: [s.url], timeoutMs: 1000, probeBinary: () => ({ found: false }) });
      expect(r.ok).toBe(true);
      expect(r.modelCount).toBe(2);
      // Both models preserved; embed model has unknown capabilities (show returned {}).
      expect(r.metadataComplete).toBe(true);
      expect(r.models[0].capabilities.text).toBe('verified');
      expect(r.models[1].capabilities.text).toBe('unknown');
    } finally { await closeServer(s.server); }
  });

  it('marks metadata incomplete when /api/show returns an error', async () => {
    const s = await startServer((req, res) => ollamaHandler(req, res, { tags: [TAG_LLAMA], showFor: () => null, showStatus: 404 }));
    try {
      const r = await discoverOllamaModels({ endpoints: [s.url], timeoutMs: 1000, probeBinary: () => ({ found: false }) });
      expect(r.ok).toBe(true);
      expect(r.modelCount).toBe(1);
      expect(r.metadataComplete).toBe(false);
      expect(r.models[0].capabilities.text).toBe('unknown');
    } finally { await closeServer(s.server); }
  });

  it('never calls inference endpoints during discovery', async () => {
    const requested = [];
    const s = await startServer((req, res) => ollamaHandler(req, res, {
      tags: [TAG_LLAMA],
      showFor: () => ({ template: 'x' }),
      onRequest: (u) => requested.push(u),
    }));
    try {
      await discoverOllamaModels({ endpoints: [s.url], timeoutMs: 1000, probeBinary: () => ({ found: false }) });
      const forbidden = requested.filter((u) => /\/api\/(generate|chat|embed)/.test(u));
      expect(forbidden).toEqual([]);
      expect(requested).toContain('/api/tags');
      expect(requested).toContain('/api/show');
    } finally { await closeServer(s.server); }
  });

  it('produces a fully serializable result (no functions/Node objects)', async () => {
    const s = await startServer((req, res) => ollamaHandler(req, res, { tags: [TAG_LLAMA], showFor: () => ({ template: 'x' }) }));
    try {
      const r = await discoverOllamaModels({ endpoints: [s.url], timeoutMs: 1000, probeBinary: () => ({ found: false }) });
      expect(() => JSON.parse(JSON.stringify(r))).not.toThrow();
    } finally { await closeServer(s.server); }
  });
});
