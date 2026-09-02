// Build logic runs in the Electron main process (electron/main.cjs), not in the renderer bundle.
// This module provides shared utilities used by both renderer and main process.

export function computeBuildEta(percent: number, elapsedMs: number): number | undefined {
  if (percent <= 0 || elapsedMs <= 0) return undefined;
  const remaining = 100 - percent;
  const msPerPercent = elapsedMs / percent;
  return Math.round((remaining * msPerPercent) / 1000);
}
