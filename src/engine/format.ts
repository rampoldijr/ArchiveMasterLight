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

/**
 * Formats a raw byte count into a human-readable localized decimal volume
 * strictly for UI presentation (1 MB = 10^6 bytes, 1 GB = 10^9 bytes).
 *
 * Rules:
 * - Exactly 0 bytes: "0 MB" (or "0 Mo" for French)
 * - 0 < bytes < 500,000: "<1 MB" (or "<1 Mo" for French)
 * - 500,000 <= bytes < 1,000,000,000: Math.min(999, Math.round(bytes / 1e6)) + " MB" (or " Mo")
 * - bytes >= 1,000,000,000: (bytes / 1e9).toFixed(1) + " GB" (or " Go")
 * - Invalid values (< 0, NaN, non-finite): Throws RangeError to prevent silently masking invalid data as empty volume.
 */
export function formatQuotaVolume(bytes: number, language?: string): string {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes < 0) {
    throw new RangeError("formatQuotaVolume: bytes must be a non-negative finite number");
  }

  const isFrench = language === "fr";
  const mbUnit = isFrench ? "Mo" : "MB";
  const gbUnit = isFrench ? "Go" : "GB";

  if (bytes === 0) {
    return `0 ${mbUnit}`;
  }

  if (bytes < 500_000) {
    return `<1 ${mbUnit}`;
  }

  if (bytes < 1_000_000_000) {
    const mb = Math.min(999, Math.round(bytes / 1_000_000));
    return `${mb} ${mbUnit}`;
  }

  const gb = bytes / 1_000_000_000;
  return `${gb.toFixed(1)} ${gbUnit}`;
}
