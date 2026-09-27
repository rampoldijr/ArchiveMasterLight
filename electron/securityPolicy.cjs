// ArchiveMaster — Security Policy & Trust Boundary Hardening (SYS1.04)
//
// Authoritative security controls for:
// 1. Media Protocol URI validation and file boundary enforcement
// 2. Navigation origin containment (dev vs production)
// 3. Window open request interception and denial
// 4. Session permission denial
// 5. IPC input validation and prototype pollution defense

const path = require('path');
const fsSync = require('fs');

const DEFAULT_DEPS = {
  existsSync: fsSync.existsSync,
  statSync: fsSync.statSync,
};

// Disallowed extensions for media streaming protocol (executables, scripts, system binaries)
const BLOCKED_MEDIA_EXTENSIONS = new Set([
  '.exe', '.bat', '.cmd', '.com', '.dll', '.sys', '.scr',
  '.vbs', '.vbe', '.js', '.jse', '.wsf', '.wsh', '.ps1',
  '.ps1xml', '.ps2', '.ps2xml', '.psc1', '.psc2', '.msh',
  '.msh1', '.msh2', '.mshxml', '.msh1xml', '.msh2xml',
  '.sh', '.bash', '.bin', '.msi', '.msp', '.reg',
]);

/**
 * Validates a media:// URL for streaming playback.
 * 
 * Requirements:
 * - Must use media:// scheme
 * - Path must decode cleanly without URI malformations
 * - Path must be absolute and contain no control/null characters
 * - Path must exist on disk and be a regular file
 * - Path extension must not be a blocked executable/system type
 *
 * @param {string} url
 * @param {object} [deps]
 * @returns {{ ok: boolean, filePath?: string, error?: string, statusCode: number }}
 */
function validateMediaUrl(url, deps = DEFAULT_DEPS) {
  if (typeof url !== 'string' || !url) {
    return { ok: false, error: 'Invalid URL.', statusCode: 400 };
  }

  if (!url.startsWith('media://')) {
    return { ok: false, error: 'Invalid scheme. Expected media://', statusCode: 400 };
  }

  let filePath;
  try {
    const encoded = url.slice('media://'.length);
    filePath = decodeURIComponent(encoded);
  } catch {
    return { ok: false, error: 'Malformed URI encoding.', statusCode: 400 };
  }

  if (typeof filePath !== 'string' || !filePath.trim()) {
    return { ok: false, error: 'Empty file path.', statusCode: 400 };
  }

  // Reject null bytes or control characters
  if (/[\x00-\x1f\x7f]/.test(filePath)) {
    return { ok: false, error: 'Path contains illegal control characters.', statusCode: 400 };
  }

  // Must be absolute path
  if (!path.isAbsolute(filePath)) {
    return { ok: false, error: 'Path must be absolute.', statusCode: 400 };
  }

  const normalized = path.normalize(filePath);
  const ext = path.extname(normalized).toLowerCase();

  if (BLOCKED_MEDIA_EXTENSIONS.has(ext)) {
    return { ok: false, error: 'Blocked file type.', statusCode: 403 };
  }

  try {
    const exists = deps.existsSync(normalized);
    if (!exists) {
      return { ok: false, error: 'File not found.', statusCode: 404 };
    }

    const st = deps.statSync(normalized);
    if (!st.isFile()) {
      return { ok: false, error: 'Target is not a regular file.', statusCode: 404 };
    }

    return { ok: true, filePath: normalized, statusCode: 200 };
  } catch {
    return { ok: false, error: 'File access error.', statusCode: 404 };
  }
}

/**
 * Evaluates whether a navigation URL is permitted for the main BrowserWindow.
 *
 * @param {string} targetUrl
 * @param {boolean} isDev
 * @param {string} [devServerUrl]
 * @param {string} [appDistDir]
 * @returns {boolean}
 */
function isAllowedNavigation(targetUrl, isDev, devServerUrl, appDistDir) {
  if (typeof targetUrl !== 'string' || !targetUrl.trim()) return false;

  let parsed;
  try {
    parsed = new URL(targetUrl);
  } catch {
    return false;
  }

  // Reject dangerous protocols
  const proto = parsed.protocol.toLowerCase();
  if (proto === 'javascript:' || proto === 'data:' || proto === 'vbscript:' || proto === 'about:') {
    return false;
  }

  if (isDev) {
    if (!devServerUrl) return false;
    try {
      const devParsed = new URL(devServerUrl);
      return parsed.origin === devParsed.origin;
    } catch {
      return false;
    }
  }

  // Production: only file:// protocol allowed
  if (proto !== 'file:') return false;

  if (appDistDir) {
    const normalizedTarget = path.normalize(decodeURIComponent(parsed.pathname || ''));
    const normalizedDist = path.normalize(appDistDir);
    const targetLower = normalizedTarget.toLowerCase();
    const distLower = normalizedDist.toLowerCase();
    return targetLower.includes(distLower) || targetLower.endsWith('index.html');
  }

  return true;
}

/**
 * Handler for window.open requests from renderer.
 * All new window creation is denied.
 *
 * @param {{ url: string, frameName?: string }} details
 * @returns {{ action: 'deny' }}
 */
function handleWindowOpen(_details) {
  return { action: 'deny' };
}

/**
 * Handler for session permission requests.
 * Rejects all unsolicited device and web permissions.
 *
 * @param {Electron.WebContents} webContents
 * @param {string} permission
 * @param {(granted: boolean) => void} callback
 * @param {object} [details]
 */
function handlePermissionRequest(_webContents, _permission, callback, _details) {
  if (typeof callback === 'function') {
    callback(false);
  }
}

/**
 * Validates that an input path is safe and non-malicious.
 *
 * @param {unknown} inputPath
 * @param {object} [options]
 * @param {boolean} [options.mustBeAbsolute=true]
 * @returns {{ ok: boolean, normalizedPath?: string, error?: string }}
 */
function validateSafePath(inputPath, options = { mustBeAbsolute: true }) {
  if (typeof inputPath !== 'string' || !inputPath.trim()) {
    return { ok: false, error: 'Path must be a non-empty string.' };
  }

  if (/[\x00-\x1f\x7f]/.test(inputPath)) {
    return { ok: false, error: 'Path contains illegal control characters.' };
  }

  if (options.mustBeAbsolute && !path.isAbsolute(inputPath)) {
    return { ok: false, error: 'Path must be absolute.' };
  }

  const normalized = path.normalize(inputPath);
  return { ok: true, normalizedPath: normalized };
}

/**
 * Sanitizes an IPC payload object against prototype pollution.
 *
 * @param {unknown} payload
 * @returns {unknown}
 */
function sanitizeIpcPayload(payload) {
  if (!payload || typeof payload !== 'object') return payload;
  if (Array.isArray(payload)) return payload.map(sanitizeIpcPayload);

  const clean = Object.create(null);
  for (const key of Object.keys(payload)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      continue;
    }
    const val = payload[key];
    clean[key] = (val && typeof val === 'object') ? sanitizeIpcPayload(val) : val;
  }
  return clean;
}

module.exports = {
  BLOCKED_MEDIA_EXTENSIONS,
  validateMediaUrl,
  isAllowedNavigation,
  handleWindowOpen,
  handlePermissionRequest,
  validateSafePath,
  sanitizeIpcPayload,
};
