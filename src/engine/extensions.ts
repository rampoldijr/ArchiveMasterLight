import extensionsData from "../../electron/extensions.json";

export interface ExtensionCategory {
  key: string;
  label: string;
  extensions: string[];
}

export type FileType =
  | "image"
  | "video"
  | "audio"
  | "pdf"
  | "sheet"
  | "doc"
  | "archive"
  | "executable"
  | "file";

const CATEGORY_MAP: Record<string, string> = {};
for (const [key, cat] of Object.entries(extensionsData.categories)) {
  for (const ext of cat.extensions) {
    CATEGORY_MAP[ext] = key;
  }
}

const CATEGORY_LABELS: Record<string, string> = {
  text: "Documents",
  sheets: "Sheets",
  presentations: "Presentations",
  images: "Photos",
  raw: "RAW",
  videos: "Videos",
  audio: "Audio",
  archives: "Archives",
  executables: "Executables",
  other: "Other",
};

export function normalizeExtension(ext: string | undefined | null): string {
  if (ext == null) return "";
  return String(ext).trim().toLowerCase().replace(/^\./, "");
}

export function getCategoryKey(ext: string | undefined | null): string {
  return CATEGORY_MAP[normalizeExtension(ext)] || "other";
}

export function getCategoryLabel(ext: string | undefined | null): string {
  const key = getCategoryKey(ext);
  const cat = extensionsData.categories[key as keyof typeof extensionsData.categories];
  return cat ? cat.label : "Other";
}

export function getCategory(ext: string | undefined | null): string {
  return CATEGORY_LABELS[getCategoryKey(ext)] || "Other";
}

export function getFileType(ext: string | undefined | null): FileType {
  const key = getCategoryKey(ext);
  switch (key) {
    case "images":
    case "raw":
      return "image";
    case "videos":
      return "video";
    case "audio":
      return "audio";
    case "sheets":
      return "sheet";
    case "presentations":
      return "doc";
    case "archives":
      return "archive";
    case "executables":
      return "executable";
    case "text":
      return normalizeExtension(ext) === "pdf" ? "pdf" : "doc";
    default:
      return "file";
  }
}

export function isImageExtension(ext: string | undefined | null): boolean {
  const key = getCategoryKey(ext);
  return key === "images" || key === "raw";
}

export function isKnownExtension(ext: string | undefined | null): boolean {
  return Object.prototype.hasOwnProperty.call(CATEGORY_MAP, normalizeExtension(ext));
}

export function allCategories(): ExtensionCategory[] {
  return Object.entries(extensionsData.categories).map(([key, cat]) => ({
    key,
    label: cat.label,
    extensions: cat.extensions.slice(),
  }));
}

export function allExtensions(): string[] {
  return Object.keys(CATEGORY_MAP);
}
