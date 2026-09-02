// Ollama inference — main-process only. Performs the minimum required local
// inference operation (POST /api/generate) against the locally-detected Ollama
// runtime. Never cloud, never telemetry, never uploads. The renderer never talks
// to Ollama directly; it reaches this module through the narrow `ollama:infer`
// IPC channel (application-controlled endpoint, strict request validation).

'use strict';

const http = require('http');
const https = require('https');
const { DEFAULT_ENDPOINTS } = require('./ollamaDetection.cjs');

const MAX_PROMPT_BYTES = 16 * 1024;   // hard reject bound for the prompt (transport backstop)
const MAX_RESPONSE_BYTES = 8 * 1024; // hard reject bound for the response (transport backstop)
const INFERENCE_TIMEOUT_MS = 30000;  // per-request HTTP socket timeout (renderer budget is stricter)

// POST a JSON body and resolve with { status, data, error }. Never rejects.
// Honors an AbortSignal (aborts the request) and a maxResponseBytes cap (aborts
// accumulation and resolves with error "output-too-large" so an oversized/malicious
// response can never grow unbounded in the main process).
function postJson(url, body, timeoutMs, signal, maxResponseBytes) {
  return new Promise((resolve) => {
    const lib = url.startsWith('https:') ? https : http;
    const payload = JSON.stringify(body);
    let settled = false;
    const done = (r) => { if (!settled) { settled = true; resolve(r); } };

    let req;
    try {
      req = lib.request(url, {
        method: 'POST',
        timeout: timeoutMs,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
        },
      }, (res) => {
        let text = '';
        let overflow = false;
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          text += chunk;
          if (!overflow && maxResponseBytes && Buffer.byteLength(text, 'utf8') > maxResponseBytes) {
            overflow = true;
            req.destroy();
            done({ status: null, data: null, error: 'output-too-large' });
          }
        });
        // Swallow the abort/error the response emits when the request is destroyed
        // mid-stream (the promise is already settled via done()).
        res.on('error', () => { /* already settled */ });
        res.on('end', () => {
          if (overflow) return;
          let data = null;
          try { data = text ? JSON.parse(text) : null; } catch { data = null; }
          done({ status: res.statusCode, data });
        });
      });
    } catch (err) {
      return done({ status: null, error: err && err.message ? err.message : 'request failed' });
    }

    req.on('timeout', () => { req.destroy(new Error('ETIMEDOUT')); });
    req.on('error', (err) => done({ status: null, error: err.code || err.message }));

    if (signal) {
      if (signal.aborted) {
        req.destroy(new Error('aborted'));
        done({ status: null, error: 'aborted' });
        return; // do not end() a destroyed request
      }
      signal.addEventListener('abort', () => req.destroy(new Error('aborted')), { once: true });
    }

    req.end(payload);
  });
}

// Minimal local inference. Returns { ok, text, error }. Never throws.
// Input/output are validated (rejected, never silently truncated).
async function inferOllama({ model, prompt, endpoints = DEFAULT_ENDPOINTS, timeoutMs = INFERENCE_TIMEOUT_MS, signal }) {
  if (typeof model !== 'string' || !model.trim()) return { ok: false, text: null, error: 'invalid-model' };
  if (typeof prompt !== 'string' || prompt.length === 0) return { ok: false, text: null, error: 'invalid-prompt' };
  if (Buffer.byteLength(prompt, 'utf8') > MAX_PROMPT_BYTES) return { ok: false, text: null, error: 'input-too-large' };

  const body = { model: model.trim(), prompt, stream: false };

  let lastError = 'unreachable';
  for (const ep of endpoints) {
    if (signal && signal.aborted) return { ok: false, text: null, error: 'aborted' };
    const base = typeof ep === 'string' ? ep.replace(/\/+$/, '') : '';
    if (!base) continue;

    const res = await postJson(base + '/api/generate', body, timeoutMs, signal, MAX_RESPONSE_BYTES);
    if (res.error === 'output-too-large') return { ok: false, text: null, error: 'output-too-large' };
    if (res.status != null && res.status >= 200 && res.status < 300) {
      if (!res.data || typeof res.data.response !== 'string') {
        return { ok: false, text: null, error: 'malformed-response' };
      }
      const text = res.data.response.trim();
      if (!text) return { ok: false, text: null, error: 'empty-response' };
      if (Buffer.byteLength(text, 'utf8') > MAX_RESPONSE_BYTES) {
        return { ok: false, text: null, error: 'output-too-large' };
      }
      return { ok: true, text, error: null };
    }
    if (res.status === 404) lastError = 'model-not-found';
    else if (res.error === 'aborted') lastError = 'aborted';
    else if (res.error) lastError = res.error;
    else if (res.status != null) lastError = 'HTTP ' + res.status;
  }

  return { ok: false, text: null, error: lastError };
}

module.exports = {
  inferOllama,
  postJson,
  MAX_PROMPT_BYTES,
  MAX_RESPONSE_BYTES,
  INFERENCE_TIMEOUT_MS,
};
