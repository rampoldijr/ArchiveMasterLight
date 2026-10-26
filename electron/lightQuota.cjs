/**
 * ArchiveMaster Light edition: 250 GB source data quota limit (in bytes).
 * 250 GB = 250,000,000,000 bytes (decimal base: 250 * 10^9).
 * This quota applies strictly and exclusively to the Light edition per project/session.
 */
const LIGHT_SOURCE_QUOTA_BYTES = 250000000000;

const LIGHT_SOURCE_QUOTA_ERROR_CODE = 'LIGHT_SOURCE_QUOTA_EXCEEDED';

const LIGHT_SOURCE_QUOTA_MESSAGE =
  'Este projeto atingiu o limite de 250 GB de dados de origem da versão Light. Reduza os ficheiros selecionados para continuar.';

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
 * @param {Array|Object} input Array of files or ArchivePlan / BuildPlanResult object.
 * @returns {{ totalBytes: number, quotaBytes: number, allowed: boolean, exceeded: boolean }}
 */
function checkLightSourceQuota(input) {
  let fileList = [];
  let foundFiles = false;

  if (Array.isArray(input)) {
    fileList = input;
    foundFiles = true;
  } else if (input && typeof input === 'object') {
    if (Array.isArray(input.files)) {
      fileList = input.files;
      foundFiles = true;
    } else if (Array.isArray(input.discs)) {
      fileList = [];
      for (const disc of input.discs) {
        if (disc && Array.isArray(disc.files)) {
          for (const f of disc.files) {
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
    const seenPaths = new Set();
    for (const file of fileList) {
      if (!file || typeof file !== 'object') continue;
      const pathKey = typeof file.path === 'string' && file.path.length > 0 ? file.path : null;
      if (pathKey) {
        if (seenPaths.has(pathKey)) continue;
        seenPaths.add(pathKey);
      }
      const size = typeof file.sizeBytes === 'number' && Number.isFinite(file.sizeBytes) && file.sizeBytes > 0
        ? file.sizeBytes
        : 0;
      totalBytes += size;
    }
  } else if (input && typeof input === 'object' && typeof input.totalBytes === 'number' && Number.isFinite(input.totalBytes) && input.totalBytes > 0) {
    totalBytes = input.totalBytes;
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

module.exports = {
  LIGHT_SOURCE_QUOTA_BYTES,
  LIGHT_SOURCE_QUOTA_ERROR_CODE,
  LIGHT_SOURCE_QUOTA_MESSAGE,
  checkLightSourceQuota,
};
