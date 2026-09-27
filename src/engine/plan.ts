import type { FileRecord, OrganizeBy, ArchivePlan, PlanOptions, DiscPlan, PlanDestinationAllocation, OversizedFileItem, PlanDestinationInput } from "./types";
import { gbToBytes, mbToBytes, tbToBytes, formatBytes, effectiveCapacityGb, effectiveCapacityMb } from "./format";
import { extractYear, extractYearMonth, extractYearMonthDay, getCategory } from "./classify";

const THUMBNAIL_EXTENSIONS = new Set(["jpg", "jpeg", "png", "webp", "gif", "tif", "tiff", "bmp", "heic", "heif"]);
function thumbnailQuality(value: number | undefined): number {
  const quality = value ?? 20;
  if (!Number.isInteger(quality) || quality < 1 || quality > 100) throw new Error("Thumbnail quality must be an integer between 1 and 100.");
  return quality;
}
function estimateThumbnailBytes(file: FileRecord, quality: number, enabled: boolean): number {
  if (!enabled || file.type !== "image" || !THUMBNAIL_EXTENSIONS.has((file.extension || "").toLowerCase().replace(/^\./, ""))) return 0;
  const factor = /^(heic|heif|tif|tiff|bmp)$/i.test(file.extension) ? 0.52 : 0.38;
  return Math.min(160 * 1024, Math.max(8 * 1024, Math.ceil(320 * 240 * factor * (0.55 + quality / 100) + 1024)));
}

const PROFILE_LABELS: Record<string, string> = {
  "dvd-4.7": "DVD 4.7 GB",
  "dvd-8.5": "DVD DL 8.5 GB",
  "bluray-25": "Blu-ray 25 GB",
  "bluray-50": "Blu-ray 50 GB",
  "mdisc-25": "M-Disc 25 GB",
  "mdisc-50": "M-Disc 50 GB",
  "mdisc-100": "M-Disc 100 GB",
  custom: "Custom",
};

export interface PlanInput {
  files: FileRecord[];
  profileKey: string;
  profileSizeGb: number;
  options: PlanOptions;
  duplicateCount?: number;
  destinations?: PlanDestinationInput[];
}

function normalizeExt(ext: string): string {
  if (!ext) return "";
  return String(ext).trim().toLowerCase().replace(/^\./, "");
}

function resolveGroupKey(file: FileRecord, organizeBy: OrganizeBy): string {
  switch (organizeBy) {
    case "year":
      return extractYear(file.date) || "unknown";
    case "year-month":
      return extractYearMonth(file.date) || "unknown";
    case "year-month-day":
      return extractYearMonthDay(file.date) || "unknown";
    case "extension":
    case "custom-extensions": {
      const ext = normalizeExt(file.extension);
      return ext ? `.${ext}` : "no-extension";
    }
    case "category":
      return getCategory(file.extension);
    case "category-year":
      return `${getCategory(file.extension)}/${extractYear(file.date) || "unknown"}`;
    case "original":
    default:
      return "original";
  }
}

function sanitizePathPart(part: string): string {
  return part.replace(/[\\/:*?"<>|]/g, "_");
}

function relativeOriginalPath(filePath: string, fileName: string, sourceRoots?: string[]): string {
  if (!filePath) return fileName;
  const norm = filePath.replace(/\\/g, "/");
  for (const root of sourceRoots || []) {
    if (!root) continue;
    const nr = String(root).replace(/\\/g, "/").replace(/\/+$/, "");
    if (norm.startsWith(nr + "/")) {
      const rel = norm.slice(nr.length + 1);
      return rel.split("/").map(sanitizePathPart).join("/");
    }
  }
  // No source root matched — preserve the directory structure without drive letters.
  const isAbsPosix = norm.startsWith("/");
  const withoutDrive = norm.replace(/^[A-Za-z]:/, "");
  const parts = withoutDrive.split("/").filter(Boolean).map(sanitizePathPart);
  if (parts.length === 0) return sanitizePathPart(fileName);
  const joined = parts.join("/");
  return isAbsPosix ? `/${joined}` : joined;
}

function buildDestinationPath(file: FileRecord, organizeBy: OrganizeBy, sourceRoots?: string[]): string {
  if (organizeBy === "original") return relativeOriginalPath(file.path, file.name, sourceRoots);
  const group = resolveGroupKey(file, organizeBy);
  return `${sanitizePathPart(group)}/${sanitizePathPart(file.name)}`;
}

function matchesCustomExtensions(file: FileRecord, customExtensions?: string[]): boolean {
  if (!customExtensions || customExtensions.length === 0) return true;
  const set = new Set(customExtensions.map((e) => normalizeExt(e)).filter(Boolean));
  return set.has(normalizeExt(file.extension));
}

// Case-insensitive collision key. The planner operates on logical paths, but the
// physical destination may be a case-insensitive filesystem (Windows NTFS) where
// "Filters.py" and "filters.py" are the SAME file. Without this normalization the
// later copy silently overwrites the earlier one (13.6 data loss). The actual
// destination filename still preserves the source casing.
function destinationKey(destPath: string): string {
  return destPath.toLowerCase();
}

// Guarantees every destination path in the plan is unique on the physical
// filesystem. Multiple source roots can share a relative layout (e.g. two folders
// each containing "sub/file-x.txt"), and case-insensitive filesystems can collapse
// case-only differences — without this the build loop would silently skip or
// overwrite the second file (data loss). Disambiguation is deterministic: files
// are processed in the plan's sort order (groupKey, then absolute path), so the
// same inputs always yield the same destPath, keeping plan fingerprints stable
// across replans and resumes.
function ensureUniqueDestPaths(sortedFiles: (FileRecord & { destPath: string; groupKey: string })[]): void {
  const used = new Set<string>();
  for (const file of sortedFiles) {
    let dest = file.destPath;
    if (used.has(destinationKey(dest))) {
      const dot = dest.lastIndexOf(".");
      const slash = dest.lastIndexOf("/");
      let n = 2;
      let candidate: string;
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
}

function nextDiscId(index: number): string {
  return `DISC_${String(index + 1).padStart(3, "0")}`;
}

const PROFILE_SIZES: Record<string, number> = {
  "dvd-4.7": 4.7,
  "dvd-8.5": 8.5,
  "bluray-25": 25,
  "bluray-50": 50,
  "mdisc-25": 25,
  "mdisc-50": 50,
  "mdisc-100": 100,
};

export function buildArchivePlan(input: PlanInput): ArchivePlan {
  const { files, profileKey, profileSizeGb, options, duplicateCount = 0, destinations: inputDestinations } = input;
  const discStartIndex = Number.isInteger(options?.discStartIndex) && options.discStartIndex! >= 0
    ? options.discStartIndex!
    : 0;

  const resolvedProfileSizeGb = typeof profileSizeGb === "number" && profileSizeGb > 0
    ? profileSizeGb
    : (PROFILE_SIZES[profileKey] || 0);

  const isCustom = profileKey === "custom" && typeof options.customSize === "number";
  const customUnit = options.customSizeUnit || "GB";
  const generateThumbnails = options.generateThumbnails !== false;
  const selectedThumbnailQuality = thumbnailQuality(options.thumbnailQuality);

  let effectiveGb: number;
  let effectiveBytes: number;

  if (isCustom) {
    if (customUnit === "MB") {
      const effectiveMb = effectiveCapacityMb(options.customSize!, options.safetyMargin);
      effectiveGb = effectiveMb / 1024;
      effectiveBytes = mbToBytes(effectiveMb);
    } else if (customUnit === "TB") {
      effectiveGb = effectiveCapacityGb(options.customSize! * 1024, options.safetyMargin);
      effectiveBytes = tbToBytes(effectiveCapacityGb(options.customSize!, options.safetyMargin));
    } else if (customUnit === "B") {
      const margin = Math.min(100, Math.max(0, options.safetyMargin || 0));
      effectiveBytes = Math.max(0, Math.round(options.customSize! * (1 - margin / 100)));
      effectiveGb = +(effectiveBytes / (1024 ** 3)).toFixed(6);
    } else {
      effectiveGb = effectiveCapacityGb(options.customSize!, options.safetyMargin);
      effectiveBytes = gbToBytes(effectiveGb);
    }
  } else {
    effectiveGb = effectiveCapacityGb(resolvedProfileSizeGb, options.safetyMargin);
    effectiveBytes = gbToBytes(effectiveGb);
  }

  let workingFiles = files || [];
  let excludedCount = 0;

  // Catalogability vs Previewability: File Types filtering is independent of
  // organization mode. All Files (customExtensions === undefined) => no filter.
  // Custom Extensions (customExtensions is an array, possibly empty) =>
  // only files matching the configured extensions are cataloged/archived.
  // This preserves Custom Extensions semantics while fixing All Files to
  // include every archive file regardless of preview/thumbnail capability.
  const hasCustomFilter = Array.isArray(options.customExtensions);
  if (hasCustomFilter) {
    if (options.customExtensions!.length === 0) {
      excludedCount = workingFiles.length;
      workingFiles = [];
    } else {
      const included: FileRecord[] = [];
      for (const f of workingFiles) {
        if (matchesCustomExtensions(f, options.customExtensions)) included.push(f);
        else excludedCount += 1;
      }
      workingFiles = included;
    }
  }

  const enriched = workingFiles.map((f) => ({
    ...f,
    destPath: buildDestinationPath(f, options.organizeBy, options.sourceRoots),
    groupKey: resolveGroupKey(f, options.organizeBy),
    thumbnailBytes: estimateThumbnailBytes(f, selectedThumbnailQuality, generateThumbnails),
  }));

  const sorted = [...enriched].sort((a, b) => {
    if (a.groupKey !== b.groupKey) return a.groupKey.localeCompare(b.groupKey);
    if (options.neverSplitDay && organizeByUsesDate(options.organizeBy)) {
      const dayA = extractYearMonthDay(a.date) || "";
      const dayB = extractYearMonthDay(b.date) || "";
      if (dayA !== dayB) return dayA.localeCompare(dayB);
    }
    return a.path.localeCompare(b.path);
  });

  ensureUniqueDestPaths(sorted);

  const rawDestinations = Array.isArray(inputDestinations)
    ? inputDestinations
    : (Array.isArray(options.destinations) ? options.destinations : []);
  const hasConfiguredDestinations = rawDestinations.length > 0;

  const normalizedDestinations: PlanDestinationAllocation[] = rawDestinations
    .filter((d) => d && (d.path || d.destinationPath))
    .map((d, index) => {
      const p = String(d.path || d.destinationPath || "").trim();
      const usable = Number.isFinite(d.usableCapacity)
        ? d.usableCapacity!
        : (Number.isFinite(d.usableBytes)
          ? d.usableBytes!
          : (Number.isFinite(d.availableBytes) ? d.availableBytes! : 0));
      return {
        destinationId: String(d.destinationId || d.id || `dest_${index + 1}`),
        path: p,
        order: Number.isInteger(d.order) ? d.order! : index,
        usableCapacity: Math.max(0, usable),
        plannedBytes: 0,
        estimatedThumbnailBytes: 0,
        projectedTotalBytes: 0,
        remainingCapacity: Math.max(0, usable),
        filesCount: 0,
        discs: [] as string[],
        status: usable > 0 ? "VALID" : "ZERO_USABLE_CAPACITY",
      };
    })
    .sort((a, b) => a.order - b.order || a.path.localeCompare(b.path));

  const validDestinations = normalizedDestinations.filter((d) => d.usableCapacity > 0);
  const maxSingleDestUsable = validDestinations.reduce((m, d) => Math.max(m, d.usableCapacity), 0);

  const unfittableFiles: Array<{ name: string; sizeBytes: number; formattedSize: string; reason: string }> = [];
  if (hasConfiguredDestinations) {
    for (const f of sorted) {
      const req = (f.sizeBytes || 0) + (f.thumbnailBytes || 0);
      if (validDestinations.length === 0 || req > maxSingleDestUsable) {
        unfittableFiles.push({
          name: f.name,
          sizeBytes: f.sizeBytes,
          formattedSize: formatBytes(f.sizeBytes),
          reason: validDestinations.length === 0
            ? "No destination with usable capacity available."
            : `File size (${formatBytes(f.sizeBytes)}) exceeds usable capacity of every destination (${formatBytes(maxSingleDestUsable)}).`,
        });
      }
    }
  }

  const discs: DiscPlan[] = [];
  const usedFileRefs = new Set<FileRecord>();
  let discIndex = discStartIndex;
  let destIdx = 0;
  let currentDest = validDestinations[destIdx] || null;

  let currentDisc: DiscPlan = {
    id: nextDiscId(discIndex),
    label: nextDiscId(discIndex),
    destinationId: currentDest ? currentDest.destinationId : undefined,
    destinationPath: currentDest ? currentDest.path : undefined,
    files: [],
    totalBytes: 0,
    estimatedThumbnailBytes: 0,
    projectedTotalBytes: 0,
    formattedSize: "0 B",
    allocationMode: "NORMAL",
    configuredCapacity: effectiveBytes,
    effectiveCapacity: effectiveBytes,
    requiredCapacity: effectiveBytes,
    warning: false,
  };

  const oversizedFiles: Array<OversizedFileItem> = [];
  const unallocatedFiles: FileRecord[] = [];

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
      formattedSize: "0 B",
      allocationMode: "NORMAL",
      configuredCapacity: effectiveBytes,
      effectiveCapacity: effectiveBytes,
      requiredCapacity: effectiveBytes,
      warning: false,
    };
  };

  const advanceDestinationIfNeeded = (neededBytes: number) => {
    if (!hasConfiguredDestinations || !currentDest) return;
    if (currentDest.remainingCapacity >= neededBytes) return;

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
    const fileProjected = file.sizeBytes + (file.thumbnailBytes || 0);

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

      const disc: DiscPlan = {
        id: nextDiscId(discIndex),
        label: nextDiscId(discIndex),
        destinationId: file.destinationId,
        destinationPath: file.destinationPath,
        files: [file],
        totalBytes: file.sizeBytes,
        estimatedThumbnailBytes: file.thumbnailBytes || 0,
        projectedTotalBytes: fileProjected,
        formattedSize: formatBytes(file.sizeBytes),
        allocationMode: "OVERSIZED_SINGLE_FILE",
        configuredCapacity: effectiveBytes,
        effectiveCapacity: fileProjected,
        requiredCapacity: fileProjected,
        warning: true,
      };
      for (const f of disc.files) usedFileRefs.add(f);
      discs.push(disc);

      if (currentDest && !isUnallocated) {
        currentDest.plannedBytes += file.sizeBytes;
        currentDest.estimatedThumbnailBytes += file.thumbnailBytes || 0;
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

    if (
      options.neverSplitDay &&
      organizeByUsesDate(options.organizeBy) &&
      !usedFileRefs.has(file)
    ) {
      const fileDay = extractYearMonthDay(file.date);
      if (fileDay) {
        const lastDay = currentDisc.files.length > 0 ? extractYearMonthDay(currentDisc.files[currentDisc.files.length - 1].date) : null;
        if (lastDay && lastDay !== fileDay) {
          const dayFiles = sorted.filter(
            (f) => extractYearMonthDay(f.date) === fileDay && !usedFileRefs.has(f)
          );
          const dayBytes = dayFiles.reduce((sum, f) => sum + f.sizeBytes, 0);
          const dayThumbnailBytes = dayFiles.reduce((sum, f) => sum + (f.thumbnailBytes || 0), 0);
          const dayTotal = dayBytes + dayThumbnailBytes;

          if (currentDisc.projectedTotalBytes + dayTotal > effectiveBytes) {
            pushCurrent();
          }

          advanceDestinationIfNeeded(dayTotal);
        }
      }
    }

    if (currentDisc.projectedTotalBytes + fileProjected > effectiveBytes) {
      pushCurrent();
    }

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
    currentDisc.estimatedThumbnailBytes += file.thumbnailBytes || 0;
    currentDisc.projectedTotalBytes += fileProjected;
    currentDisc.formattedSize = formatBytes(currentDisc.totalBytes);

    if (currentDest && !isUnallocated) {
      currentDest.plannedBytes += file.sizeBytes;
      currentDest.estimatedThumbnailBytes += file.thumbnailBytes || 0;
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
  const estimatedThumbnailBytesTotal = workingFiles.reduce((sum, f) => sum + (f.thumbnailBytes || 0), 0);
  const projectedTotal = totalBytes + estimatedThumbnailBytesTotal;
  const unallocatedBytes = unallocatedFiles.reduce((sum, f) => sum + f.sizeBytes, 0);

  const rawCapacityGb = isCustom && customUnit === "MB" ? options.customSize! / 1024
    : isCustom && customUnit === "TB" ? options.customSize! * 1024
    : profileSizeGb;

  const destinationsUsedCount = normalizedDestinations.filter((d) => d.filesCount > 0).length;
  const aggregateUsable = normalizedDestinations.reduce((s, d) => s + d.usableCapacity, 0);
  const aggregateSufficient = hasConfiguredDestinations ? aggregateUsable >= projectedTotal : true;

  const distributionFeasible = hasConfiguredDestinations
    ? (unallocatedFiles.length === 0 && unfittableFiles.length === 0 && aggregateSufficient)
    : true;

  const conditions = {
    caseA_oversizedFiles: oversizedFiles,
    caseB_unfittableFiles: unfittableFiles,
    caseC_multiDestination: destinationsUsedCount > 1,
    aggregateStatus: aggregateSufficient ? ("AGGREGATE_CAPACITY_SUFFICIENT" as const) : ("AGGREGATE_CAPACITY_INSUFFICIENT" as const),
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
    thumbnailQuality: selectedThumbnailQuality,
    estimatedThumbnailBytes: estimatedThumbnailBytesTotal,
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

export function organizeByUsesDate(organizeBy: OrganizeBy): boolean {
  return ["year", "year-month", "year-month-day", "category-year"].includes(organizeBy);
}

export function previewTree(
  files: FileRecord[],
  organizeBy: OrganizeBy,
  customExtensions?: string[]
): { text: string; style: "disc" | "folder" | "dim" | "badge" }[] {
  if (files.length === 0) {
    return [{ text: "No files indexed yet.", style: "dim" }];
  }

  const groups = new Map<string, FileRecord[]>();
  const previewFiles = organizeBy === "custom-extensions" && customExtensions && customExtensions.length > 0
    ? files.filter(f => matchesCustomExtensions(f, customExtensions))
    : files;
  for (const file of previewFiles) {
    const key = resolveGroupKey(file, organizeBy);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(file);
  }

  const sortedGroups = Array.from(groups.entries()).sort(([a], [b]) => a.localeCompare(b));
  const lines: { text: string; style: "disc" | "folder" | "dim" | "badge" }[] = [];

  for (let i = 0; i < Math.min(3, sortedGroups.length); i++) {
    const [group, groupFiles] = sortedGroups[i];
    const count = groupFiles.length;
    const dateSources = new Set(groupFiles.map((f) => f.dateSourceUsed).filter(Boolean));
    const sourceBadge = dateSources.size > 0 ? `[${Array.from(dateSources).join(", ")}]` : "";

    lines.push({ text: `DISC_00${i + 1}/`, style: "disc" });
    if (organizeBy === "original") {
      lines.push({ text: `  (Original structure preserved)`, style: "dim" });
    } else if (organizeBy === "year" || organizeBy === "extension" || organizeBy === "category" || organizeBy === "custom-extensions") {
      lines.push({ text: `  ${sanitizePathPart(group)}/  (${count} files ${sourceBadge})`, style: sourceBadge ? "badge" : "dim" });
    } else {
      const parts = group.split("/");
      let indent = 2;
      for (const part of parts) {
        lines.push({ text: `${" ".repeat(indent)}${sanitizePathPart(part)}/`, style: indent === 2 ? "folder" : "dim" });
        indent += 2;
      }
      lines.push({ text: `${" ".repeat(indent)}(${count} files ${sourceBadge})`, style: sourceBadge ? "badge" : "dim" });
    }
  }

  if (sortedGroups.length > 3) {
    lines.push({ text: `DISC_004/ ...`, style: "disc" });
  }

  return lines;
}
