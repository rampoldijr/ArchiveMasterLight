// Ollama model discovery, metadata normalization, and conservative capability
// mapping — main-process only.
//
// 10.9.2 — discovers locally-installed models and maps, conservatively and
// verifiably, what can actually be asserted about each model. It does NOT run
// any model: no /api/generate, no /api/chat, no /api/embed, no downloads, no
// automatic model selection. It builds on the 10.9.1 detection mechanism.
//
// Security: runs ONLY in the Electron main process. The sandboxed renderer never
// talks to the runtime directly — it calls `window.archiveMaster` (IPC). The
// endpoint is always controlled by the main process (127.0.0.1:11434 with the
// 10.9.1 fallback); the renderer can never supply a URL/endpoint.
//
// Privacy: only localhost metadata queries (/api/tags, /api/show). No files,
// images, text, PDFs, hashes, or user metadata are ever sent to any service.

'use strict';

const http = require('http');
const https = require('https');
const {
  detectOllama,
  httpGetJson,
  DEFAULT_ENDPOINTS,
  DEFAULT_TIMEOUT_MS,
} = require('./ollamaDetection.cjs');

const MAX_MODELS = 200;

// ─── HTTP helpers ────────────────────────────────────────────────────────────

// POST a JSON body and resolve with { status, data, error }. Never rejects.
function httpPostJson(url, body, timeoutMs) {
  return new Promise((resolve) => {
    const lib = url.startsWith('https:') ? https : http;
    const payload = JSON.stringify(body == null ? {} : body);
    let settled = false;
    const done = (r) => { if (!settled) { settled = true; resolve(r); } };
    const req = lib.request(url, {
      method: 'POST',
      timeout: timeoutMs,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload),
      },
    }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { text += chunk; });
      res.on('end', () => {
        let data = null;
        try { data = text ? JSON.parse(text) : null; } catch { data = null; }
        done({ status: res.statusCode, data });
      });
    });
    req.on('timeout', () => { req.destroy(new Error('ETIMEDOUT')); });
    req.on('error', (err) => done({ status: null, error: err.code || err.message }));
    req.end(payload);
  });
}

// ─── Capability mapping (conservative, evidence-based) ───────────────────────

const CAPABILITY_KEYS = ['text', 'vision', 'embedding', 'toolUse'];

// Map a model's runtime metadata (/api/show) to capability statuses. Explicit
// runtime metadata is the ONLY source of "verified". Model names are never used
// as proof. Absence of evidence yields "unknown", never a fabricated result.
function mapCapabilities(showData) {
  const caps = {
    text: 'unknown',
    vision: 'unknown',
    embedding: 'unknown',
    toolUse: 'unknown',
  };
  if (!showData || typeof showData !== 'object') return caps;

  // text — evidence: a non-empty chat/completion template in the model metadata.
  if (typeof showData.template === 'string' && showData.template.trim().length > 0) {
    caps.text = 'verified';
  }

  // Explicit runtime capability list (e.g. ["vision"]) — the only source for
  // vision/embedding/tool-use "verified".
  const list = Array.isArray(showData.capabilities) ? showData.capabilities : [];
  const norm = new Set(list.map((c) => String(c).toLowerCase()));
  if (norm.has('vision')) caps.vision = 'verified';
  if (norm.has('embedding') || norm.has('embeddings')) caps.embedding = 'verified';
  if (norm.has('tools') || norm.has('tool-use') || norm.has('tool_use') || norm.has('function-calling') || norm.has('function_calling')) {
    caps.toolUse = 'verified';
  }

  return caps;
}

// ─── Metadata normalization ──────────────────────────────────────────────────

function numberOrNull(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') { const n = Number(v); return Number.isFinite(n) ? n : null; }
  return null;
}

// Combine a /api/tags entry (raw) with optional /api/show details into a
// normalized LocalModelInfo. Unconfirmed fields are null; unconfirmed
// capabilities are "unknown". Never invented.
function normalizeLocalModel(raw, showData) {
  const name = raw && typeof raw.name === 'string' ? raw.name : '';
  const details = showData && showData.details && typeof showData.details === 'object' ? showData.details : {};
  return {
    name,
    model: raw && typeof raw.model === 'string' ? raw.model : null,
    size: numberOrNull(raw && raw.size),
    digest: raw && typeof raw.digest === 'string' ? raw.digest : null,
    modifiedAt: raw && typeof raw.modified_at === 'string' ? raw.modified_at : null,
    family: typeof details.family === 'string' ? details.family : null,
    parameterSize: typeof details.parameter_size === 'string' ? details.parameter_size : null,
    quantizationLevel: typeof details.quantization_level === 'string' ? details.quantization_level : null,
    capabilities: mapCapabilities(showData),
    availability: 'available',
    source: 'ollama',
  };
}

// Deterministic de-duplication by model name: the first occurrence wins.
function dedupeModels(models) {
  const seen = new Set();
  const out = [];
  for (const m of models) {
    if (seen.has(m.name)) continue;
    seen.add(m.name);
    out.push(m);
  }
  return out;
}

// ─── Local model registry (informational; query-only) ────────────────────────

class LocalModelRegistry {
  constructor() {
    this._models = new Map();
  }

  register(model) {
    if (!model || typeof model.name !== 'string' || !model.name) return this;
    this._models.set(model.name, model);
    return this;
  }

  getModels() {
    return Array.from(this._models.values());
  }

  getModel(name) {
    return this._models.get(name) || null;
  }

  // Models that expose the given capability with the given status (default:
  // only "verified").
  getModelsByCapability(capability, status = 'verified') {
    return this.getModels().filter((m) => m.capabilities && m.capabilities[capability] === status);
  }

  clear() {
    this._models.clear();
    return this;
  }

  get size() {
    return this._models.size;
  }
}

// ─── Discovery ───────────────────────────────────────────────────────────────

function resolveTimeoutMs(options) {
  return typeof options.timeoutMs === 'number' && options.timeoutMs > 0 ? options.timeoutMs : DEFAULT_TIMEOUT_MS;
}

function resolveMaxModels(options) {
  return typeof options.maxModels === 'number' && options.maxModels > 0 ? options.maxModels : MAX_MODELS;
}

// Discover Ollama models, normalize metadata, map capabilities. Returns a
// serializable LocalModelDiscoveryResult. Never throws; never runs inference.
async function discoverOllamaModels(options = {}) {
  const detection = await detectOllama(options);
  const timeoutMs = resolveTimeoutMs(options);
  const getJson = typeof options.getJson === 'function' ? options.getJson : httpGetJson;
  const postJson = typeof options.postJson === 'function' ? options.postJson : httpPostJson;
  const maxModels = resolveMaxModels(options);
  const checkedAt = new Date().toISOString();

  // Runtime not reachable → valid "unavailable" state, not a failure.
  if (!detection.available) {
    return {
      ok: true,
      available: false,
      installed: detection.installed,
      version: detection.version,
      endpoint: null,
      models: [],
      modelCount: 0,
      metadataComplete: false,
      health: 'unavailable',
      message: detection.message,
      error: detection.error,
      checkedAt,
    };
  }

  const endpoint = detection.endpoint;

  // Full tag entries (raw, incl. `model`/`details`) for enrichment.
  const tagsRes = await getJson(endpoint + '/api/tags', timeoutMs);
  if (!(tagsRes && tagsRes.status != null && tagsRes.status >= 200 && tagsRes.status < 300 && tagsRes.data && Array.isArray(tagsRes.data.models))) {
    return {
      ok: false,
      available: true,
      installed: detection.installed,
      version: detection.version,
      endpoint,
      models: [],
      modelCount: 0,
      metadataComplete: false,
      health: 'degraded',
      message: 'Ollama is reachable at ' + endpoint + ' but the model list could not be retrieved.',
      error: tagsRes && tagsRes.error ? tagsRes.error : (tagsRes && tagsRes.status != null ? 'HTTP ' + tagsRes.status : 'no response'),
      checkedAt,
    };
  }

  const rawModels = tagsRes.data.models.slice(0, maxModels);
  const enrich = options.enrichDetails !== false;

  const models = [];
  let metadataComplete = true;

  for (const raw of rawModels) {
    let showData = null;
    if (enrich) {
      const showRes = await postJson(endpoint + '/api/show', { name: raw.name }, timeoutMs);
      if (showRes && showRes.status != null && showRes.status >= 200 && showRes.status < 300 && showRes.data) {
        showData = showRes.data;
      } else {
        metadataComplete = false;
      }
    }
    models.push(normalizeLocalModel(raw, showData));
  }

  const unique = dedupeModels(models);
  const message = unique.length > 0
    ? 'Discovered ' + unique.length + ' model' + (unique.length === 1 ? '' : 's') + ' from Ollama at ' + endpoint + '.'
    : 'Ollama is available at ' + endpoint + ' but no models are installed.';

  return {
    ok: true,
    available: true,
    installed: detection.installed,
    version: detection.version,
    endpoint,
    models: unique,
    modelCount: unique.length,
    metadataComplete,
    health: 'healthy',
    message,
    error: null,
    checkedAt,
  };
}

module.exports = {
  discoverOllamaModels,
  normalizeLocalModel,
  mapCapabilities,
  dedupeModels,
  LocalModelRegistry,
  httpPostJson,
  CAPABILITY_KEYS,
  MAX_MODELS,
};
