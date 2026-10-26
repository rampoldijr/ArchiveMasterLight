/**
 * ArchiveMaster Light edition: 250 GB source data quota limit (in bytes).
 * 250 GB = 250,000,000,000 bytes (decimal base: 250 * 10^9).
 * This quota applies strictly and exclusively to the Light edition per project/session.
 */
export const LIGHT_SOURCE_QUOTA_BYTES = 250000000000;

export const LIGHT_SOURCE_QUOTA_ERROR_CODE = "LIGHT_SOURCE_QUOTA_EXCEEDED";

export const LIGHT_SOURCE_QUOTA_MESSAGE =
  "Este projeto atingiu o limite de 250 GB de dados de origem da versão Light. Reduza os ficheiros selecionados para continuar.";

export interface LightQuotaResult {
  totalBytes: number;
  quotaBytes: number;
  allowed: boolean;
  exceeded: boolean;
}

export interface MinimalFileEntry {
  path?: string;
  sizeBytes?: number;
}

/**
 * Calculates the exact sum of source file bytes from a plan or list of files
 * and determines if the Light source quota is respected.
 *
 * Rules:
 * - Sums only valid sizeBytes (finite, non-negative numbers).
 * - Performs exact integer arithmetic without internal rounding.
 * - Deduplicates files by path to prevent accidental double-counting.
 * - If given a plan summary with totalBytes, uses totalBytes safely when file records are omitted.
 *
 * @param input Array of files or ArchivePlan / BuildPlanResult object.
 * @returns {LightQuotaResult} Validation result with totalBytes, quotaBytes, allowed, and exceeded flags.
 */
export function checkLightSourceQuota(input: unknown): LightQuotaResult {
  let fileList: MinimalFileEntry[] = [];
  let foundFiles = false;

  if (Array.isArray(input)) {
    fileList = input as MinimalFileEntry[];
    foundFiles = true;
  } else if (input && typeof input === "object") {
    const candidate = input as Record<string, unknown>;
    if (Array.isArray(candidate.files)) {
      fileList = candidate.files as MinimalFileEntry[];
      foundFiles = true;
    } else if (Array.isArray(candidate.discs)) {
      fileList = [];
      for (const disc of candidate.discs) {
        if (disc && typeof disc === "object" && Array.isArray((disc as Record<string, unknown>).files)) {
          for (const f of (disc as Record<string, unknown>).files as MinimalFileEntry[]) {
            if (f) {
              fileList.push(f);
              foundFiles = true;
            }
          }
        }
      }
    }
  }

  let totalBytes = 0;

  if (foundFiles) {
    const seenPaths = new Set<string>();
    for (const file of fileList) {
      if (!file || typeof file !== "object") continue;
      const pathKey = typeof file.path === "string" && file.path.length > 0 ? file.path : null;
      if (pathKey) {
        if (seenPaths.has(pathKey)) continue;
        seenPaths.add(pathKey);
      }
      const size = typeof file.sizeBytes === "number" && Number.isFinite(file.sizeBytes) && file.sizeBytes > 0
        ? file.sizeBytes
        : 0;
      totalBytes += size;
    }
  } else if (
    input &&
    typeof input === "object" &&
    !Array.isArray(input) &&
    "totalBytes" in input &&
    typeof (input as { totalBytes?: unknown }).totalBytes === "number" &&
    Number.isFinite((input as { totalBytes: number }).totalBytes) &&
    (input as { totalBytes: number }).totalBytes > 0
  ) {
    totalBytes = (input as { totalBytes: number }).totalBytes;
  }

  const allowed = totalBytes <= LIGHT_SOURCE_QUOTA_BYTES;
  const exceeded = totalBytes > LIGHT_SOURCE_QUOTA_BYTES;

  return {
    totalBytes,
    quotaBytes: LIGHT_SOURCE_QUOTA_BYTES,
    allowed,
    exceeded,
  };
}
