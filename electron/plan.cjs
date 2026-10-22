// Distribuição de arquivos por discos — roda no processo main (CJS).
// Porta de src/engine/plan.ts com correções: IDs únicos de disco, suporte a
// unidades MB/GB/TB e organização por extensões personalizadas.
const extensions = require('./extensions.cjs');
const { estimateThumbnailBytes, normalizeQuality } = require('./thumbnailEstimation.cjs');
const {
  PER_DISC_METADATA_OVERHEAD_BYTES,
  ROOT_METADATA_OVERHEAD_BYTES,
} = require('./destinationCapacity.cjs');

const PROFILE_LABELS = {
  'dvd-4.7': 'DVD 4.7 GB',
  'dvd-8.5': 'DVD DL 8.5 GB',
  'bluray-25': 'Blu-ray 25 GB',
  'bluray-50': 'Blu-ray 50 GB',
  'mdisc-25': 'M-Disc 25 GB',
  'mdisc-50': 'M-Disc 50 GB',
  'mdisc-100': 'M-Disc 100 GB',
  custom: 'Custom',
};

function formatBytes(bytes) {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unitIdx = 0;
  while (value >= 1024 && unitIdx < units.length - 1) {
    value /= 1024;
    unitIdx += 1;
  }
  return `${value.toFixed(value >= 10 ? 1 : 2)} ${units[unitIdx]}`;
}

const GB_BYTES = 1024 ** 3;
const MB_BYTES = 1024 ** 2;
const TB_BYTES = 1024 ** 4;

function gbToBytes(gb) {
  return Math.round(gb * GB_BYTES);
}

function mbToBytes(mb) {
  return Math.round(mb * MB_BYTES);
}

function tbToBytes(tb) {
  return Math.round(tb * TB_BYTES);
}

function effectiveCapacity(profileSizeGb, safetyMarginPercent) {
  const margin = Math.min(100, Math.max(0, Number(safetyMarginPercent) || 0));
  return +(profileSizeGb * (1 - margin / 100)).toFixed(2);
}

function normalizeExt(ext) {
  if (!ext) return '';
  return String(ext).trim().toLowerCase().replace(/^\./, '');
}

const DATE_ORGANIZE = ['year', 'year-month', 'year-month-day', 'category-year'];

function extractYear(dateString) {
  if (!dateString) return null;
  const match = String(dateString).match(/(\d{4})/);
  return match ? match[1] : null;
}

function extractYearMonth(dateString) {
  if (!dateString) return null;
  const match = String(dateString).match(/(\d{4})-(\d{2})/);
  return match ? `${match[1]}/${match[2]}` : null;
}

function extractYearMonthDay(dateString) {
  if (!dateString) return null;
  const match = String(dateString).match(/(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[1]}/${match[2]}/${match[3]}` : null;
}

function sanitizePathPart(part) {
  return part.replace(/[\\/:*?"<>|]/g, '_');
}

function resolveGroupKey(file, organizeBy, customExtensions) {
  switch (organizeBy) {
    case 'year':
      return extractYear(file.date) || 'unknown';
    case 'year-month':
      return extractYearMonth(file.date) || 'unknown';
    case 'year-month-day':
      return extractYearMonthDay(file.date) || 'unknown';
    case 'extension':
    case 'custom-extensions': {
      const ext = normalizeExt(file.extension);
      return ext ? `.${ext}` : 'no-extension';
    }
    case 'category':
      return extensions.getCategory(file.extension);
    case 'category-year':
      return `${extensions.getCategory(file.extension)}/${extractYear(file.date) || 'unknown'}`;
    case 'original':
    default:
      return 'original';
  }
}

function buildDestinationPath(file, organizeBy, customExtensions, sourceRoots) {
  if (organizeBy === 'original') {
    return relativeOriginalPath(file.path, file.name, sourceRoots);
  }
  const group = resolveGroupKey(file, organizeBy, customExtensions);
  const parts = group.split('/').filter(Boolean).map(sanitizePathPart);
  return [...parts, sanitizePathPart(file.name)].join('/');
}

function relativeOriginalPath(filePath, fileName, sourceRoots) {
  if (!filePath) return fileName;
  const norm = filePath.replace(/\\/g, '/');
  for (const root of sourceRoots || []) {
    if (!root) continue;
    const nr = String(root).replace(/\\/g, '/').replace(/\/+$/, '');
    if (norm.startsWith(nr + '/')) {
      const rel = norm.slice(nr.length + 1);
      return rel.split('/').map(sanitizePathPart).join('/');
    }
  }
  const isAbsPosix = norm.startsWith('/');
  const withoutDrive = norm.replace(/^[A-Za-z]:/, '');
  const parts = withoutDrive.split('/').filter(Boolean).map(sanitizePathPart);
  if (parts.length === 0) return sanitizePathPart(fileName);
  const joined = parts.join('/');
  return isAbsPosix ? `/${joined}` : joined;
}

function nextDiscId(index) {
  return `DISC_${String(index + 1).padStart(3, '0')}`;
}

function matchesCustomExtensions(file, customExtensions) {
  if (!customExtensions || customExtensions.length === 0) return true;
  const set = new Set(customExtensions.map((e) => normalizeExt(e)).filter(Boolean));
  return set.has(normalizeExt(file.extension));
}

// Case-insensitive collision key. The planner operates on logical paths, but the
// physical destination may be a case-insensitive filesystem (Windows NTFS) where
// "Filters.py" and "filters.py" are the SAME file. Without this normalization the
// later copy silently overwrites the earlier one (13.6 data loss). The actual
// destination filename still preserves the source casing.
function destinationKey(destPath) {
  return String(destPath).toLowerCase();
}

// Guarantees every destination path in the plan is unique on the physical
// filesystem. Multiple source roots can share a relative layout (e.g. two folders
// each containing "sub/file-x.txt"), and case-insensitive filesystems can collapse
// case-only differences — without this the build loop would silently skip or
// overwrite the second file (data loss). Disambiguation is deterministic: files
// are processed in the plan's sort order (groupKey, then absolute path), so the
// same inputs always yield the same destPath, keeping plan fingerprints stable
// across replans and resumes.
function ensureUniqueDestPaths(sortedFiles) {
  const used = new Set();
  for (const file of sortedFiles) {
    let dest = file.destPath;
    if (used.has(destinationKey(dest))) {
      const dot = dest.lastIndexOf('.');
      const slash = dest.lastIndexOf('/');
      let n = 2;
      let candidate;
      do {
        const suffix = ` (${n})`;
        if (dot > slash) candidate = `${dest.slice(0, dot)}${suffix}${dest.slice(dot)}`;
        else candidate = `${dest}${suffix}`;
        n += 1;
      } while (used.has(destinationKey(candidate)));
      dest = candidate;
    }
    used.add(destinationKey(dest));
    file.destPath = dest;
  }
  return sortedFiles;
}

const PROFILE_SIZES = {
  'dvd-4.7': 4.7,
  'dvd-8.5': 8.5,
  'bluray-25': 25,
  'bluray-50': 50,
  'mdisc-25': 25,
  'mdisc-50': 50,
  'mdisc-100': 100,
};

function buildArchivePlan(input) {
  const { files, profileKey, profileSizeGb, options = {}, duplicateCount = 0, destinations: inputDestinations } = input;
  const discStartIndex = Number.isInteger(options?.discStartIndex) && options.discStartIndex >= 0
    ? options.discStartIndex
    : 0;

  const resolvedProfileSizeGb = typeof profileSizeGb === 'number' && profileSizeGb > 0
    ? profileSizeGb
    : (PROFILE_SIZES[profileKey] || 0);

  const normalizedProfileKey = String(profileKey || '').toLowerCase();
  const isCustom = (normalizedProfileKey === 'custom' || normalizedProfileKey === 'custom-size') && (typeof options.customSize === 'number' || (typeof profileSizeGb === 'number' && profileSizeGb > 0));
  const customUnit = options.customSizeUnit || 'GB';
  const customVal = typeof options.customSize === 'number' ? options.customSize : (typeof profileSizeGb === 'number' ? profileSizeGb : 0);
  const generateThumbnails = options.generateThumbnails !== false;
  const thumbnailQuality = normalizeQuality(options.thumbnailQuality ?? 20);

  let effectiveGb;
  let effectiveBytes;

  if (isCustom) {
    if (customUnit === 'MB') {
      const effectiveMb = effectiveCapacity(customVal, options.safetyMargin);
      effectiveGb = effectiveMb / 1024;
      effectiveBytes = mbToBytes(effectiveMb);
    } else if (customUnit === 'TB') {
      const effectiveTb = effectiveCapacity(customVal, options.safetyMargin);
      effectiveGb = effectiveTb * 1024;
      effectiveBytes = tbToBytes(effectiveTb);
    } else if (customUnit === 'B') {
      const margin = Math.min(100, Math.max(0, options.safetyMargin || 0));
      effectiveBytes = Math.max(0, Math.round(customVal * (1 - margin / 100)));
      effectiveGb = +(effectiveBytes / GB_BYTES).toFixed(6);
    } else {
      effectiveGb = effectiveCapacity(customVal, options.safetyMargin);
      effectiveBytes = gbToBytes(effectiveGb);
    }
  } else {
    effectiveGb = effectiveCapacity(resolvedProfileSizeGb, options.safetyMargin);
    effectiveBytes = gbToBytes(effectiveGb);
  }

  let workingFiles = files || [];
  let excludedCount = 0;

  // Catalogability != Previewability: explicit customExtensions array means
  // Custom Extensions mode (even empty => exclude all). Undefined => All Files
  // (no filtering). Independent of organizeBy so All Files always catalogs
  // every file regardless of preview/thumbnail availability.
  const hasCustomFilter = Array.isArray(options.customExtensions);
  if (hasCustomFilter) {
    if (options.customExtensions.length === 0) {
      excludedCount = workingFiles.length;
      workingFiles = [];
    } else {
      const included = [];
      for (const f of workingFiles) {
        if (matchesCustomExtensions(f, options.customExtensions)) included.push(f);
        else excludedCount += 1;
      }
      workingFiles = included;
    }
  }

  const enriched = workingFiles.map((f) => ({
    ...f,
    destPath: buildDestinationPath(f, options.organizeBy, options.customExtensions, options.sourceRoots),
    groupKey: resolveGroupKey(f, options.organizeBy, options.customExtensions),
    thumbnailBytes: estimateThumbnailBytes(f, thumbnailQuality, generateThumbnails),
  }));

  const sorted = [...enriched].sort((a, b) => {
    if (a.groupKey !== b.groupKey) return a.groupKey.localeCompare(b.groupKey);
    if (options.neverSplitDay && DATE_ORGANIZE.includes(options.organizeBy)) {
      const dayA = extractYearMonthDay(a.date) || '';
      const dayB = extractYearMonthDay(b.date) || '';
      if (dayA !== dayB) return dayA.localeCompare(dayB);
    }
    return (a.path || '').localeCompare(b.path || '');
  });

  ensureUniqueDestPaths(sorted);

  // Destinations configuration: accept from input.destinations or options.destinations
  const rawDestinations = Array.isArray(inputDestinations)
    ? inputDestinations
    : (Array.isArray(options.destinations) ? options.destinations : []);

  const hasConfiguredDestinations = rawDestinations.length > 0;

  const exhaustedList = [
    ...(Array.isArray(options.exhaustedDestinations) ? options.exhaustedDestinations : []),
  ].map((p) => String(p || '').trim().toLowerCase());

  // Normalize destinations: sort deterministically by order, then path
  const normalizedDestinations = rawDestinations
    .filter((d) => d && (d.path || d.destinationPath))
    .map((d, index) => {
      const p = String(d.path || d.destinationPath || '').trim();
      const pLower = p.toLowerCase();
      const isExhausted = d.status === 'exhausted' || d.status === 'EXHAUSTED' || exhaustedList.some((e) => pLower === e || pLower.startsWith(e + path.sep) || e.startsWith(pLower + path.sep));
      const usable = isExhausted ? 0 : (Number.isFinite(d.usableCapacity)
        ? d.usableCapacity
        : (Number.isFinite(d.usableBytes)
          ? d.usableBytes
          : (Number.isFinite(d.availableBytes) ? d.availableBytes : 0)));
      return {
        destinationId: String(d.destinationId || d.id || `dest_${index + 1}`),
        path: p,
        order: Number.isInteger(d.order) ? d.order : index,
        usableCapacity: Math.max(0, usable),
        plannedBytes: 0,
        estimatedThumbnailBytes: 0,
        metadataOverheadBytes: 0,
        projectEstimateBytes: 0,
        projectedTotalBytes: 0,
        remainingCapacity: Math.max(0, usable),
        filesCount: 0,
        discs: [],
        status: isExhausted ? 'EXHAUSTED' : (usable > 0 ? 'VALID' : 'ZERO_USABLE_CAPACITY'),
      };
    })
    .sort((a, b) => a.order - b.order || a.path.localeCompare(b.path));

  const validDestinations = normalizedDestinations.filter((d) => d.usableCapacity > 0 && d.status !== 'EXHAUSTED');
  const activeDestinations = validDestinations.length > 0 ? validDestinations : normalizedDestinations;
  const maxSingleDestUsable = activeDestinations.reduce((m, d) => Math.max(m, d.usableCapacity), 0);

  // CASE B detection: any single file that exceeds usable capacity of every destination
  const unfittableFiles = [];
  if (hasConfiguredDestinations) {
    for (const f of sorted) {
      const req = (f.sizeBytes || 0) + (f.thumbnailBytes || 0);
      if (validDestinations.length === 0 || req > maxSingleDestUsable) {
        unfittableFiles.push({
          name: f.name,
          sizeBytes: f.sizeBytes,
          formattedSize: formatBytes(f.sizeBytes),
          reason: validDestinations.length === 0
            ? 'No destination with usable capacity available.'
            : `File size (${formatBytes(f.sizeBytes)}) exceeds usable capacity of every destination (${formatBytes(maxSingleDestUsable)}).`,
        });
      }
    }
  }

  const discs = [];
  let discIndex = discStartIndex;
  let destIdx = 0;
  let currentDest = validDestinations[destIdx] || null;

  let currentDisc = {
    id: nextDiscId(discIndex),
    label: nextDiscId(discIndex),
    destinationId: currentDest ? currentDest.destinationId : undefined,
    destinationPath: currentDest ? currentDest.path : undefined,
    files: [],
    totalBytes: 0,
    estimatedThumbnailBytes: 0,
    projectedTotalBytes: 0,
    formattedSize: '0 B',
    allocationMode: 'NORMAL',
    configuredCapacity: effectiveBytes,
    effectiveCapacity: effectiveBytes,
    requiredCapacity: effectiveBytes,
    warning: false,
  };

  const usedFileRefs = new Set();
  const oversizedFiles = [];
  const unallocatedFiles = [];

  const pushCurrent = () => {
    if (currentDisc.files.length === 0) return;
    for (const f of currentDisc.files) usedFileRefs.add(f);
    discs.push(currentDisc);
    if (currentDest && !currentDest.discs.includes(currentDisc.id)) {
      currentDest.discs.push(currentDisc.id);
    }
    discIndex += 1;
    currentDisc = {
      id: nextDiscId(discIndex),
      label: nextDiscId(discIndex),
      destinationId: currentDest ? currentDest.destinationId : undefined,
      destinationPath: currentDest ? currentDest.path : undefined,
      files: [],
      totalBytes: 0,
      estimatedThumbnailBytes: 0,
      projectedTotalBytes: 0,
      formattedSize: '0 B',
      allocationMode: 'NORMAL',
      configuredCapacity: effectiveBytes,
      effectiveCapacity: effectiveBytes,
      requiredCapacity: effectiveBytes,
      warning: false,
    };
  };

  const advanceDestinationIfNeeded = (neededBytes) => {
    if (!hasConfiguredDestinations || !currentDest) return;
    if (currentDest.remainingCapacity >= neededBytes) return;

    // Find next destination that can hold neededBytes
    let nextIdx = destIdx + 1;
    while (nextIdx < validDestinations.length && validDestinations[nextIdx].remainingCapacity < neededBytes) {
      nextIdx += 1;
    }
    if (nextIdx < validDestinations.length) {
      pushCurrent();
      destIdx = nextIdx;
      currentDest = validDestinations[destIdx];
      currentDisc.destinationId = currentDest.destinationId;
      currentDisc.destinationPath = currentDest.path;
    }
  };

  for (const file of sorted) {
    const fileProjected = file.sizeBytes + file.thumbnailBytes;

    // CASE A: File larger than logical disc / Custom Size
    if (fileProjected > effectiveBytes) {
      oversizedFiles.push({
        name: file.name,
        sizeBytes: file.sizeBytes,
        formattedSize: formatBytes(file.sizeBytes),
        discLabel: nextDiscId(discIndex),
        configuredCapacity: effectiveBytes,
        formattedConfiguredCapacity: formatBytes(effectiveBytes),
        requiredCapacity: fileProjected,
        formattedRequiredCapacity: formatBytes(fileProjected),
      });

      // Advance destination if current cannot hold this oversized file
      advanceDestinationIfNeeded(fileProjected);

      pushCurrent();

      let isUnallocated = false;
      if (hasConfiguredDestinations && currentDest && currentDest.remainingCapacity < fileProjected) {
        unallocatedFiles.push(file);
        isUnallocated = true;
        file.destinationId = currentDest ? currentDest.destinationId : (validDestinations[0]?.destinationId || undefined);
        file.destinationPath = currentDest ? currentDest.path : (validDestinations[0]?.path || undefined);
      } else {
        file.destinationId = currentDest ? currentDest.destinationId : undefined;
        file.destinationPath = currentDest ? currentDest.path : undefined;
      }

      const disc = {
        id: nextDiscId(discIndex),
        label: nextDiscId(discIndex),
        destinationId: file.destinationId,
        destinationPath: file.destinationPath,
        files: [file],
        totalBytes: file.sizeBytes,
        estimatedThumbnailBytes: file.thumbnailBytes,
        projectedTotalBytes: fileProjected,
        formattedSize: formatBytes(file.sizeBytes),
        allocationMode: 'OVERSIZED_SINGLE_FILE',
        configuredCapacity: effectiveBytes,
        effectiveCapacity: fileProjected,
        requiredCapacity: fileProjected,
        warning: true,
      };
      for (const f of disc.files) usedFileRefs.add(f);
      discs.push(disc);

      if (currentDest && !isUnallocated) {
        currentDest.plannedBytes += file.sizeBytes;
        currentDest.estimatedThumbnailBytes += file.thumbnailBytes;
        currentDest.projectedTotalBytes += fileProjected;
        currentDest.remainingCapacity = Math.max(0, currentDest.usableCapacity - currentDest.projectedTotalBytes);
        currentDest.filesCount += 1;
        if (!currentDest.discs.includes(disc.id)) {
          currentDest.discs.push(disc.id);
        }
      }

      discIndex += 1;
      currentDisc.id = nextDiscId(discIndex);
      currentDisc.label = nextDiscId(discIndex);
      currentDisc.destinationId = currentDest ? currentDest.destinationId : undefined;
      currentDisc.destinationPath = currentDest ? currentDest.path : undefined;
      continue;
    }

    // Never Split a Day: check if incoming day can fit on current disc & current destination
    if (
      options.neverSplitDay &&
      DATE_ORGANIZE.includes(options.organizeBy) &&
      currentDisc.files.length > 0
    ) {
      const lastFile = currentDisc.files[currentDisc.files.length - 1];
      const lastDay = extractYearMonthDay(lastFile.date);
      const fileDay = extractYearMonthDay(file.date);
      if (lastDay && fileDay && lastDay !== fileDay) {
        const dayFiles = sorted.filter(
          (f) =>
            extractYearMonthDay(f.date) === fileDay &&
            !usedFileRefs.has(f)
        );
        const dayBytes = dayFiles.reduce((sum, f) => sum + f.sizeBytes, 0);
        const dayThumbnailBytes = dayFiles.reduce((sum, f) => sum + f.thumbnailBytes, 0);
        const dayTotal = dayBytes + dayThumbnailBytes;

        // If day doesn't fit on current disc, close it
        if (currentDisc.projectedTotalBytes + dayTotal > effectiveBytes) {
          pushCurrent();
        }

        // If day doesn't fit on current destination, advance destination
        advanceDestinationIfNeeded(dayTotal);
      }
    }

    // Check if file fits on current disc
    if (currentDisc.projectedTotalBytes + fileProjected > effectiveBytes) {
      pushCurrent();
    }

    // Advance destination if current destination is full and another has capacity
    advanceDestinationIfNeeded(fileProjected);

    let isUnallocated = false;
    if (hasConfiguredDestinations && currentDest && currentDest.remainingCapacity < fileProjected) {
      unallocatedFiles.push(file);
      isUnallocated = true;
      file.destinationId = currentDest ? currentDest.destinationId : (validDestinations[0]?.destinationId || undefined);
      file.destinationPath = currentDest ? currentDest.path : (validDestinations[0]?.path || undefined);
    } else {
      file.destinationId = currentDest ? currentDest.destinationId : undefined;
      file.destinationPath = currentDest ? currentDest.path : undefined;
    }

    currentDisc.files.push(file);
    currentDisc.totalBytes += file.sizeBytes;
    currentDisc.estimatedThumbnailBytes += file.thumbnailBytes;
    currentDisc.projectedTotalBytes += fileProjected;
    currentDisc.formattedSize = formatBytes(currentDisc.totalBytes);

    if (currentDest && !isUnallocated) {
      currentDest.plannedBytes += file.sizeBytes;
      currentDest.estimatedThumbnailBytes += file.thumbnailBytes;
      currentDest.projectedTotalBytes += fileProjected;
      currentDest.remainingCapacity = Math.max(0, currentDest.usableCapacity - currentDest.projectedTotalBytes);
      currentDest.filesCount += 1;
      if (!currentDest.discs.includes(currentDisc.id)) {
        currentDest.discs.push(currentDisc.id);
      }
    }
  }

  pushCurrent();

  const totalBytes = workingFiles.reduce((sum, f) => sum + f.sizeBytes, 0);
  const estimatedThumbnailBytesTotal = enriched.reduce((sum, f) => sum + (f.thumbnailBytes || 0), 0);
  const projectedTotal = totalBytes + estimatedThumbnailBytesTotal;
  const unallocatedBytes = unallocatedFiles.reduce((sum, f) => sum + f.sizeBytes, 0);

  const rawCapacityGb =
    isCustom && customUnit === 'MB'
      ? options.customSize / 1024
      : isCustom && customUnit === 'TB'
      ? options.customSize * 1024
      : profileSizeGb;

  // Calculate destination-level and plan-level auxiliary metadata overhead (BUG-001)
  const isContinuation = discStartIndex > 0 || options.resumed === true;
  for (let dIdx = 0; dIdx < normalizedDestinations.length; dIdx++) {
    const d = normalizedDestinations[dIdx];
    const discOverhead = (d.discs ? d.discs.length : 0) * PER_DISC_METADATA_OVERHEAD_BYTES;
    const rootOverhead = (!isContinuation && dIdx === 0 && (d.discs ? d.discs.length : 0) > 0) ? ROOT_METADATA_OVERHEAD_BYTES : 0;
    d.metadataOverheadBytes = discOverhead + rootOverhead;
    d.projectEstimateBytes = d.projectedTotalBytes + d.metadataOverheadBytes;
    d.remainingUsableBytes = Math.max(0, d.usableCapacity - d.projectEstimateBytes);
  }

  const metadataOverheadBytes = discs.length > 0 ? (ROOT_METADATA_OVERHEAD_BYTES + discs.length * PER_DISC_METADATA_OVERHEAD_BYTES) : 0;
  const projectEstimateBytes = projectedTotal + metadataOverheadBytes;

  const destinationsUsedCount = normalizedDestinations.filter((d) => d.filesCount > 0).length;
  const aggregateUsable = normalizedDestinations.reduce((s, d) => s + d.usableCapacity, 0);
  const aggregateSufficient = hasConfiguredDestinations
    ? (options.accountAuxiliaryCapacity ? aggregateUsable >= projectEstimateBytes : aggregateUsable >= projectedTotal)
    : true;

  const distributionFeasible = hasConfiguredDestinations
    ? (unallocatedFiles.length === 0 && unfittableFiles.length === 0 && aggregateSufficient)
    : true;

  const conditions = {
    caseA_oversizedFiles: oversizedFiles,
    oversizedFiles,
    caseB_unfittableFiles: unfittableFiles,
    unfittableFiles,
    caseC_multiDestination: destinationsUsedCount > 1,
    aggregateStatus: aggregateSufficient ? 'AGGREGATE_CAPACITY_SUFFICIENT' : 'AGGREGATE_CAPACITY_INSUFFICIENT',
    distributionFeasible,
  };

  return {
    profileLabel: PROFILE_LABELS[profileKey] || profileKey,
    rawCapacityGb,
    safetyMarginPercent: options.safetyMargin,
    effectiveCapacityGb: effectiveGb,
    effectiveCapacityBytes: effectiveBytes,
    totalFiles: workingFiles.length,
    totalBytes,
    formattedTotalSize: formatBytes(totalBytes),
    generateThumbnails,
    thumbnailQuality,
    estimatedThumbnailBytes: estimatedThumbnailBytesTotal,
    metadataOverheadBytes,
    projectEstimateBytes,
    projectedTotalBytes: projectedTotal,
    duplicateCount,
    excludedCount,
    discs,
    oversizedFiles,
    destinations: normalizedDestinations,
    destinationAllocations: normalizedDestinations,
    distributionFeasible,
    conditions,
    unallocatedFiles,
    unallocatedBytes,
  };
}

function previewTree(files, organizeBy, customExtensions) {
  if (!files || files.length === 0) {
    return [{ text: 'No files indexed yet.', style: 'dim' }];
  }

  const groups = new Map();
  for (const file of files) {
    const key = resolveGroupKey(file, organizeBy, customExtensions);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(file);
  }

  const sortedGroups = Array.from(groups.entries()).sort(([a], [b]) => a.localeCompare(b));
  const lines = [];

  for (let i = 0; i < Math.min(3, sortedGroups.length); i++) {
    const [group, groupFiles] = sortedGroups[i];
    const count = groupFiles.length;
    const dateSources = new Set(groupFiles.map((f) => f.dateSourceUsed).filter(Boolean));
    const sourceBadge = dateSources.size > 0 ? `[${Array.from(dateSources).join(', ')}]` : '';

    lines.push({ text: `DISC_00${i + 1}/`, style: 'disc' });
    if (organizeBy === 'original') {
      lines.push({ text: '  (Original structure preserved)', style: 'dim' });
    } else if (organizeBy === 'year' || organizeBy === 'extension' || organizeBy === 'category' || organizeBy === 'custom-extensions') {
      lines.push({ text: `  ${sanitizePathPart(group)}/  (${count} files ${sourceBadge})`, style: sourceBadge ? 'badge' : 'dim' });
    } else {
      const parts = group.split('/');
      let indent = 2;
      for (const part of parts) {
        lines.push({ text: `${' '.repeat(indent)}${sanitizePathPart(part)}/`, style: indent === 2 ? 'folder' : 'dim' });
        indent += 2;
      }
      lines.push({ text: `${' '.repeat(indent)}(${count} files ${sourceBadge})`, style: sourceBadge ? 'badge' : 'dim' });
    }
  }

  if (sortedGroups.length > 3) {
    lines.push({ text: 'DISC_004/ ...', style: 'disc' });
  }

  return lines;
}

module.exports = {
  buildArchivePlan,
  previewTree,
  resolveGroupKey,
  buildDestinationPath,
  matchesCustomExtensions,
  formatBytes,
  estimateThumbnailBytes,
  normalizeQuality,
};
