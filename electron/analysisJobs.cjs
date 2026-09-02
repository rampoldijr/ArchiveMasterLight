// MB46 P14 — application-wide job registry (main process). Long-running
// operations belong to the APPLICATION, not a single page: a stable jobId lets
// the renderer reconnect after navigation, query progress, retrieve results and
// cancel. Concurrency policy is preserved (a single active duplicate analysis);
// the registry is a thin state wrapper, NOT a new engine.
//
// MB48 — job-state persistence: the registry can OPTIONALLY persist job metadata
// (via a `persist` callback) so terminal/interrupted jobs survive an application
// restart. Results stay in-memory (persisted jobs have resultAvailable:false).
// A job that was `running` when the app closed is rehydrated as `interrupted`
// (never falsely completed, never auto-resumed).

const crypto = require('crypto');

function makeId(prefix) {
  return `${prefix}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
}

const TERMINAL = new Set(['completed', 'failed', 'cancelled', 'interrupted']);

function createRegistry(options) {
  const jobs = new Map();
  const order = [];
  const MAX_KEPT = 20; // in-memory retention for finished jobs (recent only)
  const persist = options && typeof options.persist === 'function' ? options.persist : null;

  function notify(statusChanged) {
    if (!persist) return;
    persist({ statusChanged: !!statusChanged, entries: toPersistable() });
  }

  function createJob({ type, meta } = {}) {
    const job = {
      id: makeId('job'),
      type: typeof type === 'string' && type ? type : 'generic',
      status: 'running', // running | cancelling | completed | failed | cancelled | interrupted
      createdAt: Date.now(),
      updatedAt: Date.now(),
      phase: null,
      counters: {},
      error: null,
      result: null,
      meta: meta && typeof meta === 'object' ? meta : {},
    };
    jobs.set(job.id, job);
    order.push(job.id);
    notify(true);
    return job;
  }

  function update(id, patch) {
    const job = jobs.get(id);
    if (!job) return null;
    let statusChanged = false;
    if (patch && typeof patch === 'object') {
      if (typeof patch.status === 'string' && patch.status !== job.status) { job.status = patch.status; statusChanged = true; }
      if (typeof patch.phase === 'string') job.phase = patch.phase;
      if (patch.counters && typeof patch.counters === 'object') job.counters = { ...job.counters, ...patch.counters };
      if (patch.error != null) job.error = patch.error;
      if (patch.result !== undefined) job.result = patch.result;
    }
    job.updatedAt = Date.now();
    notify(statusChanged);
    return job;
  }

  // Rehydrate persisted job metadata after an application restart. Jobs that were
  // still running when the app closed become `interrupted` (honest, terminal-ish).
  // Returns the list of jobs that transitioned to interrupted.
  function rehydrate(entries) {
    const interrupted = [];
    for (const e of Array.isArray(entries) ? entries : []) {
      if (!e || !e.id || typeof e.type !== 'string') continue;
      const status = VALID_STATUS.has(e.status) ? e.status : 'interrupted';
      const wasRunning = status === 'running' || status === 'cancelling';
      const job = {
        id: e.id,
        type: e.type,
        status: wasRunning ? 'interrupted' : status,
        createdAt: typeof e.createdAt === 'number' ? e.createdAt : Date.now(),
        updatedAt: Date.now(),
        phase: typeof e.phase === 'string' ? e.phase : null,
        counters: e.counters && typeof e.counters === 'object' ? { ...e.counters } : {},
        error: typeof e.error === 'string' ? e.error : null,
        result: null, // results are never persisted
        meta: e.meta && typeof e.meta === 'object' ? { ...e.meta } : {},
        ...(wasRunning ? { interruptedAt: Date.now() } : {}),
      };
      if (jobs.has(job.id)) continue; // never duplicate an id
      jobs.set(job.id, job);
      order.push(job.id);
      if (wasRunning) interrupted.push(job);
    }
    notify(true);
    return interrupted;
  }

  function get(id) {
    return jobs.get(id) || null;
  }

  function list() {
    return order
      .map((id) => jobs.get(id))
      .filter(Boolean)
      .map(toPublic);
  }

  // Metadata-only projection for persistence (no result body, no ephemeral data).
  function toPersistable() {
    return order
      .map((id) => jobs.get(id))
      .filter(Boolean)
      .map((job) => ({
        id: job.id,
        type: job.type,
        status: job.status,
        createdAt: job.createdAt,
        updatedAt: job.updatedAt,
        ...(job.phase ? { phase: job.phase } : {}),
        ...(Object.keys(job.counters || {}).length ? { counters: { ...job.counters } } : {}),
        ...(job.error ? { error: job.error } : {}),
        ...(Object.keys(job.meta || {}).length ? { meta: { ...job.meta } } : {}),
        ...(job.interruptedAt ? { interruptedAt: job.interruptedAt } : {}),
      }));
  }

  function toPublic(job) {
    return {
      id: job.id,
      type: job.type,
      status: job.status,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
      phase: job.phase,
      counters: { ...job.counters },
      error: job.error,
      hasResult: job.result !== null,
      resultAvailable: job.result !== null,
      meta: { ...job.meta },
    };
  }

  function prune() {
    // Keep running/cancelling jobs; keep only the most recent finished ones.
    let finished = order.filter((id) => {
      const s = jobs.get(id)?.status;
      return TERMINAL.has(s);
    });
    const excess = finished.slice(0, Math.max(0, finished.length - MAX_KEPT));
    for (const id of excess) {
      jobs.delete(id);
      const i = order.indexOf(id);
      if (i >= 0) order.splice(i, 1);
    }
  }

  return { createJob, update, rehydrate, get, list, toPersistable, prune };
}

const VALID_STATUS = new Set(['running', 'cancelling', 'completed', 'failed', 'cancelled', 'interrupted']);

module.exports = { createRegistry };