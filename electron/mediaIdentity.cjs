// Media / Destination Identity (MB51).
//
// Robust identity for archive destinations. Drive letters and mount points can
// change, so identity is derived from the strongest reliably-available Windows
// identity: libuv reports the volume serial number as `stat.dev` on Windows,
// combined with the filesystem type and the normalized root path. A human
// volume label is probed best-effort and never blocks or fails a build.
const fsSync = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const { fsTypeLabel } = require('./destinationCapacity.cjs');

const labelCache = new Map();

/**
 * Synchronous media identity inspection (used inside the build path).
 * Never throws. `device` is the volume serial number as exposed by libuv on
 * Windows (stable, not fabricated); `fsType` is the raw statfs type constant.
 * @param {string} root
 * @returns {{ok:boolean,error?:string,mediaId?:string,root?:string,device?:number,fsType?:number,fsTypeLabel?:string,volumeLabel?:string|null,identityReliability?:string,capacityBytes?:number,freeBytes?:number}}
 */
function inspectMedia(root) {
  const norm = path.resolve(root);
  let stat;
  let s;
  try {
    stat = fsSync.statSync(norm);
    if (!stat.isDirectory()) return { ok: false, error: 'Media path is not a directory.' };
  } catch {
    return { ok: false, error: 'Media path does not exist.' };
  }
  try {
    s = fsSync.statfsSync(norm);
  } catch (err) {
    return { ok: false, error: `Cannot inspect media filesystem (${err instanceof Error ? err.message : 'statfs failed'}).` };
  }
  const device = typeof stat.dev === 'number' ? stat.dev : 0;
  const fsType = typeof s.type === 'number' ? s.type : 0;
  const u = fsType >>> 0;
  const seed = `${device}|${u}|${norm.toLowerCase()}`;
  const mediaId = `media-${crypto.createHash('sha256').update(seed, 'utf8').digest('hex').slice(0, 16)}`;
  const identityReliability = device > 0 ? 'volume-serial' : 'root-path-only';
  return {
    ok: true,
    mediaId,
    root: norm,
    device,
    fsType: u,
    fsTypeLabel: fsTypeLabel(u),
    volumeLabel: null,
    identityReliability,
    capacityBytes: s.blocks * s.bsize,
    freeBytes: s.bavail * s.bsize,
  };
}

/**
 * Best-effort Windows volume label probe via CIM. Cached per root; bounded by a
 * hard timeout; never throws; returns null on any failure.
 * @param {string} root
 * @returns {Promise<string|null>}
 */
function probeVolumeLabel(root) {
  const norm = path.resolve(root);
  if (labelCache.has(norm)) return Promise.resolve(labelCache.get(norm));
  const driveLetter = path.parse(norm).root.replace(/[\\/]+$/, '');
  const ps = `(Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='${driveLetter}'" | Select-Object -ExpandProperty VolumeName)`;
  return new Promise((resolve) => {
    let settled = false;
    const done = (value) => {
      if (settled) return;
      settled = true;
      labelCache.set(norm, value);
      resolve(value);
    };
    let child;
    try {
      child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true });
    } catch {
      done(null);
      return;
    }
    let out = '';
    child.stdout.on('data', (d) => { out += String(d); });
    child.stderr.on('data', () => { /* ignore */ });
    child.on('error', () => done(null));
    child.on('close', () => {
      const value = (out || '').trim();
      done(value || null);
    });
    setTimeout(() => {
      try { child.kill(); } catch { /* ignore */ }
      done(null);
    }, 2500);
  });
}

module.exports = { inspectMedia, probeVolumeLabel };