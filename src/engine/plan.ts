import type { FileRecord, OrganizeBy, ArchivePlan, PlanOptions, DiscPlan } from "./types";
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

export function buildArchivePlan(input: PlanInput): ArchivePlan {
  const { files, profileKey, profileSizeGb, options, duplicateCount = 0 } = input;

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
    } else {
      effectiveGb = effectiveCapacityGb(options.customSize!, options.safetyMargin);
      effectiveBytes = gbToBytes(effectiveGb);
    }
  } else {
    effectiveGb = effectiveCapacityGb(profileSizeGb, options.safetyMargin);
    effectiveBytes = gbToBytes(effectiveGb);
  }

  let workingFiles = files;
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

  const discs: DiscPlan[] = [];
  const usedFileRefs = new Set<FileRecord>();
  let discIndex = 0;
  let currentDisc: DiscPlan = {
    id: nextDiscId(discIndex),
    label: nextDiscId(discIndex),
    files: [],
    totalBytes: 0,
    estimatedThumbnailBytes: 0,
    projectedTotalBytes: 0,
    formattedSize: "0 B",
  };

  const pushCurrent = () => {
    if (currentDisc.files.length === 0) return;
    for (const f of currentDisc.files) usedFileRefs.add(f);
    discs.push(currentDisc);
    discIndex += 1;
    currentDisc = {
      id: nextDiscId(discIndex),
      label: nextDiscId(discIndex),
      files: [],
      totalBytes: 0,
      estimatedThumbnailBytes: 0,
      projectedTotalBytes: 0,
      formattedSize: "0 B",
    };
  };

  for (const file of sorted) {
    if (file.sizeBytes + file.thumbnailBytes > effectiveBytes) {
      const disc = {
        id: nextDiscId(discIndex),
        label: nextDiscId(discIndex),
        files: [file],
        totalBytes: file.sizeBytes,
        estimatedThumbnailBytes: file.thumbnailBytes,
        projectedTotalBytes: file.sizeBytes + file.thumbnailBytes,
        formattedSize: formatBytes(file.sizeBytes),
      };
      for (const f of disc.files) usedFileRefs.add(f);
      discs.push(disc);
      discIndex += 1;
      currentDisc.id = nextDiscId(discIndex);
      currentDisc.label = nextDiscId(discIndex);
      continue;
    }
    if (currentDisc.projectedTotalBytes + file.sizeBytes + file.thumbnailBytes > effectiveBytes) {
      pushCurrent();
    }

    if (
      options.neverSplitDay &&
      organizeByUsesDate(options.organizeBy) &&
      currentDisc.files.length > 0
    ) {
      const lastFile = currentDisc.files[currentDisc.files.length - 1];
      const lastDay = extractYearMonthDay(lastFile.date);
      const fileDay = extractYearMonthDay(file.date);
      if (lastDay && fileDay && lastDay !== fileDay) {
        const dayFiles = sorted.filter(
          (f) => extractYearMonthDay(f.date) === fileDay && !usedFileRefs.has(f) && f !== file
        );
        const dayBytes = dayFiles.reduce((sum, f) => sum + f.sizeBytes, 0) + file.sizeBytes;
        const dayThumbnailBytes = dayFiles.reduce((sum, f) => sum + (f.thumbnailBytes || 0), 0) + (file.thumbnailBytes || 0);
        if (currentDisc.projectedTotalBytes + dayBytes + dayThumbnailBytes > effectiveBytes) {
          pushCurrent();
        }
      }
    }

    currentDisc.files.push(file);
    currentDisc.totalBytes += file.sizeBytes;
    currentDisc.estimatedThumbnailBytes += file.thumbnailBytes;
    currentDisc.projectedTotalBytes += file.sizeBytes + file.thumbnailBytes;
    currentDisc.formattedSize = formatBytes(currentDisc.totalBytes);
  }

  pushCurrent();

  const totalBytes = workingFiles.reduce((sum, f) => sum + f.sizeBytes, 0);
  const estimatedThumbnailBytesTotal = workingFiles.reduce((sum, f) => sum + (f.thumbnailBytes || 0), 0);
  const rawCapacityGb = isCustom && customUnit === "MB" ? options.customSize! / 1024
    : isCustom && customUnit === "TB" ? options.customSize! * 1024
    : profileSizeGb;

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
    projectedTotalBytes: totalBytes + estimatedThumbnailBytesTotal,
    duplicateCount,
    excludedCount,
    discs,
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
