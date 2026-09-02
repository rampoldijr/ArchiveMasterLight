// Pure video-comparison math helpers (no React, no DOM, no Electron).

export const MEDIA_SCHEME = "media";

// Container extensions the renderer treats as video files (matches the backend
// "video" classification plus common Ogg variants).
const VIDEO_EXTS = new Set([".mp4", ".webm", ".ogg", ".ogv", ".m4v", ".mov", ".avi", ".mkv", ".wmv"]);

// Containers Chromium can natively render without conversion. Actual playback
// still depends on the codec, which the browser verifies at load time — this is
// a container-level gate only, not a codec guarantee.
const RENDERABLE_VIDEO_EXTS = new Set([".mp4", ".webm", ".ogg", ".ogv"]);

export function isVideoFile(extension: string | null | undefined): boolean {
  return VIDEO_EXTS.has((extension || "").toLowerCase());
}

export function isChromiumRenderableVideo(extension: string | null | undefined): boolean {
  return RENDERABLE_VIDEO_EXTS.has((extension || "").toLowerCase());
}

// Build the sandboxed media-streaming URL for a local file path. The renderer
// never sees file:// paths.
export function mediaSourceUrl(filePath: string): string {
  return `${MEDIA_SCHEME}://${encodeURIComponent(filePath)}`;
}

// Coerce an arbitrary duration input to a safe non-negative finite number.
export function normalizeDuration(seconds: number | null | undefined): number {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) return 0;
  return seconds;
}

// Clamp a media time into [0, duration]. Safe for NaN/Infinity/zero duration.
export function clampMediaTime(time: number, duration: number): number {
  const d = normalizeDuration(duration);
  if (typeof time !== "number" || !Number.isFinite(time)) return 0;
  if (d === 0) return 0;
  return Math.min(Math.max(0, time), d);
}

// Deterministic synced-seek mapping across possibly-different durations:
// clamp the source time to the target's duration.
export function syncTargetTime(sourceTime: number, targetDuration: number): number {
  return clampMediaTime(sourceTime, targetDuration);
}

// Format seconds as M:SS (or H:MM:SS when >= 1 hour). Invalid inputs → "00:00".
export function formatMediaTime(seconds: number | null | undefined): string {
  const total = Math.floor(normalizeDuration(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (h > 0) return `${pad(h)}:${pad(m)}:${pad(s)}`;
  return `${pad(m)}:${pad(s)}`;
}
