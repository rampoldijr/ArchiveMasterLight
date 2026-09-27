export function parseSizeToBytes(size: string): number {
  const trimmed = size.trim().toUpperCase();
  const match = trimmed.match(/^([0-9.]+)\s*([KMGT]?B)$/);
  if (!match) return 0;
  const value = parseFloat(match[1]);
  const unit = match[2];
  const multipliers: Record<string, number> = {
    B: 1,
    KB: 1024,
    MB: 1024 ** 2,
    GB: 1024 ** 3,
    TB: 1024 ** 4,
  };
  return Math.round(value * (multipliers[unit] || 1));
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unitIdx = 0;
  while (value >= 1024 && unitIdx < units.length - 1) {
    value /= 1024;
    unitIdx += 1;
  }
  return `${value.toFixed(value >= 10 ? 1 : 2)} ${units[unitIdx]}`;
}

export function gbToBytes(gb: number): number {
  return Math.round(gb * 1024 ** 3);
}

export function mbToBytes(mb: number): number {
  return Math.round(mb * 1024 ** 2);
}

export function tbToBytes(tb: number): number {
  return Math.round(tb * 1024 ** 4);
}

export function effectiveCapacityGb(profileSizeGb: number, safetyMarginPercent?: number): number {
  const margin = Math.min(100, Math.max(0, Number(safetyMarginPercent) || 0));
  return +(profileSizeGb * (1 - margin / 100)).toFixed(2);
}

export function effectiveCapacityMb(profileSizeMb: number, safetyMarginPercent?: number): number {
  const margin = Math.min(100, Math.max(0, Number(safetyMarginPercent) || 0));
  return +(profileSizeMb * (1 - margin / 100)).toFixed(2);
}
