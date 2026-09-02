// Ollama runtime detection — main-process only.
//
// Detects whether an Ollama runtime is installed/reachable WITHOUT installing
// Ollama, downloading models, starting the runtime, or running inference.
//
// Security: this module runs ONLY in the Electron main process. The sandboxed
// renderer never talks to the runtime directly; it calls `window.archiveMaster`
// (IPC), which invokes this module over localhost only. No file://, no arbitrary
// IPC, no network beyond localhost.
//
// Non-invasive: only localhost HTTP GETs (/api/version, /api/tags) and a
// read-only, best-effort binary presence check. No writes, no downloads, no
// server start, no model pull.

'use strict';

const http = require('http');
const https = require('https');
const path = require('path');
const fs = require('fs');
const { spawnSync } = require('child_process');

const DEFAULT_ENDPOINTS = ['http://127.0.0.1:11434', 'http://localhost:11434'];
const DEFAULT_TIMEOUT_MS = 1500;
const DEFAULT_BINARY = 'ollama';

// GET a URL and resolve with { status, data, error }. Never rejects; a network
// failure resolves with status:null + error code, and a non-JSON body resolves
// with data:null.
function httpGetJson(url, timeoutMs) {
  return new Promise((resolve) => {
    const lib = url.startsWith('https:') ? https : http;
    let settled = false;
    const done = (r) => { if (!settled) { settled = true; resolve(r); } };
    const req = lib.get(url, { timeout: timeoutMs }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => {
        let data = null;
        try { data = body ? JSON.parse(body) : null; } catch { data = null; }
        done({ status: res.statusCode, data });
      });
    });
    req.on('timeout', () => { req.destroy(new Error('ETIMEDOUT')); });
    req.on('error', (err) => done({ status: null, error: err.code || err.message }));
  });
}

// Extract a version string from `ollama --version` output, e.g.
// "ollama version is 0.5.7" or "0.5.7". Returns null if unparseable.
function parseOllamaVersion(text) {
  if (typeof text !== 'string') return null;
  const m = text.match(/(\d+\.\d+(?:\.\d+)?(?:[-+][0-9A-Za-z.-]+)?)/);
  return m ? m[1] : null;
}

// Normalize an Ollama /api/tags model entry to a minimal serializable shape.
// Returns unknown fields as null — never fabricated.
function normalizeModel(raw) {
  const name = raw && typeof raw.name === 'string' ? raw.name : '';
  return {
    name,
    digest: raw && typeof raw.digest === 'string' ? raw.digest : null,
    size: raw && typeof raw.size === 'number' ? raw.size : (raw && typeof raw.size === 'string' ? (Number(raw.size) || null) : null),
    modifiedAt: raw && typeof raw.modified_at === 'string' ? raw.modified_at : null,
  };
}

// Well-known install locations for the Ollama binary (read-only existence check).
// Cross-platform best-effort; PATH lookup (spawnSync) is the primary signal.
function wellKnownBinaryPaths() {
  const paths = [];
  const env = process.env || {};
  if (typeof env.LOCALAPPDATA === 'string' && env.LOCALAPPDATA) {
    paths.push(path.join(env.LOCALAPPDATA, 'Programs', 'Ollama', 'ollama.exe'));
  }
  if (typeof env.PROGRAMFILES === 'string' && env.PROGRAMFILES) {
    paths.push(path.join(env.PROGRAMFILES, 'Ollama', 'ollama.exe'));
  }
  paths.push('/usr/local/bin/ollama', '/opt/homebrew/bin/ollama');
  return paths;
}

// Best-effort, non-invasive presence check for the Ollama binary. Does NOT start
// the server. Returns { found, version?, error? } where `error` signals an
// unexpected failure (found=false + error set => installation state unknown).
function probeBinary(command) {
  const name = typeof command === 'string' && command ? command : DEFAULT_BINARY;
  let r;
  try {
    r = spawnSync(name, ['--version'], { timeout: 2000, encoding: 'utf8', shell: false, windowsHide: true });
  } catch (err) {
    return { found: false, error: err && err.message ? err.message : 'spawn failed' };
  }
  if (r.error) {
    if (r.error.code === 'ENOENT') {
      for (const p of wellKnownBinaryPaths()) {
        try { if (fs.existsSync(p)) return { found: true, version: null }; } catch { /* ignore */ }
      }
      return { found: false };
    }
    return { found: false, error: r.error.code || r.error.message };
  }
  const text = ((r.stdout || '') || (r.stderr || '')).trim();
  return { found: true, version: parseOllamaVersion(text) };
}

// Detect Ollama and return a structured report. Options are injectable for
// hermetic testing:
//   endpoints  — candidate base URLs to probe (defaults to localhost:11434)
//   timeoutMs  — per-request timeout (defaults to 1500ms)
//   getJson    — transport (defaults to Node http/https)
//   probeBinary — binary presence probe (defaults to spawnSync-based probe)
async function detectOllama(options = {}) {
  const endpoints = Array.isArray(options.endpoints) && options.endpoints.length > 0
    ? options.endpoints
    : DEFAULT_ENDPOINTS;
  const timeoutMs = typeof options.timeoutMs === 'number' && options.timeoutMs > 0
    ? options.timeoutMs
    : DEFAULT_TIMEOUT_MS;
  const getJson = typeof options.getJson === 'function' ? options.getJson : httpGetJson;
  const probe = typeof options.probeBinary === 'function' ? options.probeBinary : probeBinary;
  const checkedAt = new Date().toISOString();

  // 1. Probe /api/version across candidate endpoints.
  let reachable = false;
  let version = null;
  let endpoint = null;
  let httpStatus = null;
  let latencyMs = null;
  let lastError = null;

  for (const ep of endpoints) {
    const base = typeof ep === 'string' ? ep.replace(/\/+$/, '') : '';
    if (!base) continue;
    const t0 = Date.now();
    const res = await getJson(base + '/api/version', timeoutMs);
    if (res && res.status != null && res.status >= 200 && res.status < 300 && res.data && typeof res.data.version === 'string') {
      reachable = true;
      endpoint = base;
      version = res.data.version;
      httpStatus = res.status;
      latencyMs = Date.now() - t0;
      break;
    }
    if (res && res.error) lastError = res.error;
    else if (res && res.status != null) lastError = 'HTTP ' + res.status;
  }

  // 2. Model list (only when reachable).
  let models = [];
  let modelsAvailable = false;
  let modelsError = null;
  if (reachable && endpoint) {
    const res = await getJson(endpoint + '/api/tags', timeoutMs);
    if (res && res.status != null && res.status >= 200 && res.status < 300 && res.data && Array.isArray(res.data.models)) {
      models = res.data.models.map(normalizeModel);
      modelsAvailable = true;
    } else {
      modelsError = res && res.error ? res.error : (res && res.status != null ? 'HTTP ' + res.status : 'no response');
    }
  }

  // 3. Installed check. Reachable implies installed+running. Otherwise probe the
  //    binary (non-invasive); a clean miss => not installed, an unexpected probe
  //    error => unknown (null), never a fabricated "false".
  let installed;
  if (reachable) {
    installed = true;
  } else {
    const bin = probe();
    if (bin && bin.error) installed = null;
    else installed = !!(bin && bin.found);
  }

  // 4. Health + human-readable message.
  const health = !reachable ? 'unavailable' : (modelsAvailable ? 'healthy' : 'degraded');
  const modelCount = models.length;

  let message;
  if (health === 'healthy') {
    message = 'Ollama ' + (version || '') + ' is running at ' + endpoint + ' (' + modelCount + ' model' + (modelCount === 1 ? '' : 's') + ' installed).';
  } else if (health === 'degraded') {
    message = 'Ollama ' + (version || '') + ' is reachable at ' + endpoint + ' but its model list could not be retrieved' + (modelsError ? ' (' + modelsError + ')' : '') + '.';
  } else if (installed === true) {
    message = 'Ollama is installed but not running (no response from ' + endpoints[0] + ').';
  } else if (installed === null) {
    message = 'Ollama could not be detected (no response from ' + endpoints[0] + ').';
  } else {
    message = 'Ollama is not installed.';
  }

  const error = health === 'unavailable'
    ? (installed === true ? 'not-running' : (installed === null ? 'unknown' : 'not-installed'))
    : (modelsError || null);

  return {
    checkedAt,
    available: reachable,
    installed,
    version,
    endpoint,
    endpointsProbed: endpoints.map((e) => (typeof e === 'string' ? e : String(e))),
    httpStatus,
    latencyMs,
    models,
    modelCount,
    modelsAvailable,
    health,
    message,
    error,
  };
}

module.exports = {
  detectOllama,
  httpGetJson,
  parseOllamaVersion,
  normalizeModel,
  probeBinary,
  DEFAULT_ENDPOINTS,
  DEFAULT_TIMEOUT_MS,
};
