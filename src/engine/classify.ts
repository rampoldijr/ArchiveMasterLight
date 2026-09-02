import {
  getCategory,
  getFileType,
  isImageExtension,
} from "./extensions";

export { getCategory, getFileType, isImageExtension };

export function extractExtension(name: string): string {
  const idx = name.lastIndexOf(".");
  return idx > 0 ? name.slice(idx) : "";
}

export function extractYear(dateString: string): string | null {
  if (!dateString) return null;
  const match = dateString.match(/(\d{4})/);
  return match ? match[1] : null;
}

export function extractYearMonth(dateString: string): string | null {
  if (!dateString) return null;
  const match = dateString.match(/(\d{4})-(\d{2})/);
  return match ? `${match[1]}/${match[2]}` : null;
}

export function extractYearMonthDay(dateString: string): string | null {
  if (!dateString) return null;
  const match = dateString.match(/(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[1]}/${match[2]}/${match[3]}` : null;
}
