// Custom-extension + size helpers (MEGA BATCH 40). Pure renderer-side utilities.
// Extension normalization reuses the single source of truth (src/engine/extensions.ts
// ← electron/extensions.json) via normalizeExtension; no second normalization system.
// MB46 P3: categorized extension catalogue + search reuse the SAME canonical catalog
// (extensions.json) — no duplicate extension knowledge is introduced.
import { normalizeExtension, getCategoryKey } from "../../engine/extensions";

// Canonical: letters/digits, optional leading letter-or-digit requirement, max 20
// chars, allow '-'/'_' (no separators, no wildcards, no path characters).
const EXT_RE = /^[a-z0-9][a-z0-9_-]{0,19}$/;

// MB46 category groups (ordered Images → … → Other) mapped from the canonical
// extensions.json category keys.
const CATEGORY_TO_GROUP: Record<string, string> = {
  images: "images",
  videos: "videos",
  audio: "audio",
  text: "documents",
  sheets: "documents",
  presentations: "documents",
  raw: "raw",
  archives: "archives",
  executables: "executables",
  other: "other",
};

const GROUP_ORDER = ["images", "videos", "audio", "documents", "raw", "archives", "executables", "other"] as const;

const GROUP_LABELS: Record<string, string> = {
  images: "Images",
  videos: "Videos",
  audio: "Audio",
  documents: "Documents / Text",
  raw: "RAW",
  archives: "Archives",
  executables: "Executables / System",
  other: "Other / Miscellaneous",
};

export interface ExtensionCategoryGroup {
  key: string;
  label: string;
  extensions: string[];
}

// Group a flat extension list into the MB46-ordered categories, using the
// canonical getCategoryKey. Unknown extensions fall into "Other".
export function categorizeExtensions(extensions: string[]): ExtensionCategoryGroup[] {
  const buckets = new Map<string, string[]>();
  for (const g of GROUP_ORDER) buckets.set(g, []);
  for (const ext of extensions) {
    const n = normalizeExtension(ext);
    if (!n) continue;
    const group = CATEGORY_TO_GROUP[getCategoryKey(n)] || "other";
    if (!buckets.get(group)?.includes(n)) buckets.get(group)?.push(n);
  }
  const out: ExtensionCategoryGroup[] = [];
  for (const g of GROUP_ORDER) {
    const list = buckets.get(g) || [];
    if (list.length === 0) continue;
    out.push({ key: g, label: GROUP_LABELS[g], extensions: list });
  }
  return out;
}

// Search filters the catalogue without mutating it (case-insensitive substring on
// extension and group label). Empty query returns everything.
export function filterExtensionGroups(groups: ExtensionCategoryGroup[], query: string): ExtensionCategoryGroup[] {
  const q = (query || "").trim().toLowerCase();
  if (!q) return groups;
  return groups
    .map((g) => ({ ...g, extensions: g.extensions.filter((e) => e.toLowerCase().includes(q) || `.${e}`.includes(q)) }))
    .filter((g) => g.extensions.length > 0 || g.label.toLowerCase().includes(q));
}

export function normalizeCustomExtension(input: string): string | null {
  const n = normalizeExtension(input);
  if (!n) return null;
  if (!EXT_RE.test(n)) return null;
  return n;
}

export function addCustomExtension(list: string[], input: string): { list: string[]; error?: string } {
  const n = normalizeCustomExtension(input);
  if (!n) return { list, error: "Invalid or empty extension. Use letters, digits, '-' or '_'." };
  if (list.includes(n)) return { list, error: `Extension .${n} is already added.` };
  return { list: [...list, n] };
}

export function removeCustomExtension(list: string[], ext: string): string[] {
  return list.filter((e) => e !== ext);
}

export const SIZE_UNITS = { B: 1, KB: 1024, MB: 1024 * 1024, GB: 1024 * 1024 * 1024 } as const;
export type SizeUnit = keyof typeof SIZE_UNITS;

// Deterministic bytes conversion (no rounding beyond the integer byte result).
// Empty / invalid / non-positive values map to 0 (no bound / unlimited).
export function toBytes(value: string, unit: SizeUnit): number {
  const n = Number(value);
  if (!value || !Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n * SIZE_UNITS[unit]);
}