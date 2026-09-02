// 14.10-R1 — Comparison Workspace preview resolver (pure helpers).
// Single source for "is this entry an image the WIC pipeline can preview?"
// Reuses the exact extension list already used by Catalog Viewer / GenericComparison.

const IMAGE_PREVIEW_EXTENSIONS = new Set([
  'jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg', 'heic', 'heif', 'tif', 'tiff',
]);

export interface PreviewTargetLike {
  extension?: string | null;
  name?: string | null;
}

/**
 * Resolve the effective lowercase extension (with leading dot) for an entry,
 * deriving it from the filename when the extension field is missing/empty —
 * duplicate-engine group files carry no extension field.
 */
export function resolvePreviewExtension(entry: PreviewTargetLike): string {
  const direct = String(entry.extension || '').toLowerCase();
  if (direct) return direct.startsWith('.') ? direct : `.${direct}`;
  const name = String(entry.name || '');
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return '';
  return name.slice(dot).toLowerCase();
}

/** True when the entry resolves to an image extension supported by the existing preview pipeline. */
export function isPreviewableImage(entry: PreviewTargetLike): boolean {
  const ext = resolvePreviewExtension(entry);
  return IMAGE_PREVIEW_EXTENSIONS.has(ext.replace(/^\./, ''));
}
