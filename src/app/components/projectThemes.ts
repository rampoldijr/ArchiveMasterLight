import {
  Users,
  Briefcase,
  Plane,
  User,
  Video,
  Camera,
  FileText,
  Building,
  Heart,
  Music,
  Database,
  Sparkles,
  FolderArchive,
  Package,
  HardDrive,
  Folder,
  Image,
  Layers,
  type LucideIcon,
} from "lucide-react";
import type { RegistryProjectEntry } from "../../types/electron";

export interface ThemePreset {
  id: string;
  label: string;
  iconName: string;
  accent: string;
  bgSubtle: string;
  borderSubtle: string;
}

export const THEME_PRESETS: ThemePreset[] = [
  {
    id: "family",
    label: "Family",
    iconName: "users",
    accent: "#ec4899",
    bgSubtle: "rgba(236, 72, 153, 0.15)",
    borderSubtle: "rgba(236, 72, 153, 0.3)",
  },
  {
    id: "work",
    label: "Work",
    iconName: "briefcase",
    accent: "#3b82f6",
    bgSubtle: "rgba(59, 130, 246, 0.15)",
    borderSubtle: "rgba(59, 130, 246, 0.3)",
  },
  {
    id: "travel",
    label: "Travel",
    iconName: "plane",
    accent: "#10b981",
    bgSubtle: "rgba(16, 185, 129, 0.15)",
    borderSubtle: "rgba(16, 185, 129, 0.3)",
  },
  {
    id: "personal",
    label: "Personal",
    iconName: "user",
    accent: "#f59e0b",
    bgSubtle: "rgba(245, 158, 11, 0.15)",
    borderSubtle: "rgba(245, 158, 11, 0.3)",
  },
  {
    id: "videos",
    label: "Videos",
    iconName: "video",
    accent: "#8b5cf6",
    bgSubtle: "rgba(139, 92, 246, 0.15)",
    borderSubtle: "rgba(139, 92, 246, 0.3)",
  },
  {
    id: "photos",
    label: "Photos",
    iconName: "camera",
    accent: "#06b6d4",
    bgSubtle: "rgba(6, 182, 212, 0.15)",
    borderSubtle: "rgba(6, 182, 212, 0.3)",
  },
  {
    id: "documents",
    label: "Documents",
    iconName: "file-text",
    accent: "#64748b",
    bgSubtle: "rgba(100, 116, 139, 0.15)",
    borderSubtle: "rgba(100, 116, 139, 0.3)",
  },
  {
    id: "business",
    label: "Business",
    iconName: "building",
    accent: "#6366f1",
    bgSubtle: "rgba(99, 102, 241, 0.15)",
    borderSubtle: "rgba(99, 102, 241, 0.3)",
  },
];

export const AVAILABLE_ICONS: { name: string; label: string; icon: LucideIcon }[] = [
  { name: "users", label: "Family / Users", icon: Users },
  { name: "briefcase", label: "Work / Briefcase", icon: Briefcase },
  { name: "plane", label: "Travel / Plane", icon: Plane },
  { name: "user", label: "Personal / User", icon: User },
  { name: "video", label: "Videos / Film", icon: Video },
  { name: "camera", label: "Photos / Camera", icon: Camera },
  { name: "file-text", label: "Documents / File", icon: FileText },
  { name: "building", label: "Business / Building", icon: Building },
  { name: "heart", label: "Heart / Favorites", icon: Heart },
  { name: "music", label: "Audio / Music", icon: Music },
  { name: "database", label: "Database", icon: Database },
  { name: "folder-archive", label: "Archive Box", icon: FolderArchive },
  { name: "package", label: "Package", icon: Package },
  { name: "hard-drive", label: "Hard Drive", icon: HardDrive },
  { name: "sparkles", label: "Special / Sparkles", icon: Sparkles },
  { name: "folder", label: "Folder", icon: Folder },
  { name: "image", label: "Image / Media", icon: Image },
  { name: "layers", label: "Projects / Layers", icon: Layers },
];

export interface AccentColorFamily {
  family: string;
  colors: { label: string; hex: string }[];
}

export const EXPANDED_PALETTE: AccentColorFamily[] = [
  {
    family: "Blue",
    colors: [
      { label: "Windows Blue", hex: "#0a66ed" },
      { label: "Royal Blue", hex: "#2563eb" },
      { label: "Vivid Blue", hex: "#3b82f6" },
      { label: "Sky Blue", hex: "#60a5fa" },
    ],
  },
  {
    family: "Cyan & Teal",
    colors: [
      { label: "Dark Cyan", hex: "#0891b2" },
      { label: "Cyan", hex: "#06b6d4" },
      { label: "Teal", hex: "#14b8a6" },
      { label: "Aqua Teal", hex: "#2dd4bf" },
    ],
  },
  {
    family: "Green & Lime",
    colors: [
      { label: "Forest Green", hex: "#16a34a" },
      { label: "Emerald", hex: "#10b981" },
      { label: "Green", hex: "#22c55e" },
      { label: "Lime", hex: "#84cc16" },
    ],
  },
  {
    family: "Yellow & Orange",
    colors: [
      { label: "Gold Yellow", hex: "#eab308" },
      { label: "Amber", hex: "#f59e0b" },
      { label: "Orange", hex: "#f97316" },
      { label: "Rust Orange", hex: "#ea580c" },
    ],
  },
  {
    family: "Red & Pink",
    colors: [
      { label: "Crimson", hex: "#dc2626" },
      { label: "Red", hex: "#ef4444" },
      { label: "Rose", hex: "#ec4899" },
      { label: "Deep Pink", hex: "#db2777" },
    ],
  },
  {
    family: "Purple, Violet & Indigo",
    colors: [
      { label: "Purple", hex: "#9333ea" },
      { label: "Violet", hex: "#8b5cf6" },
      { label: "Indigo", hex: "#6366f1" },
      { label: "Dark Indigo", hex: "#4f46e5" },
    ],
  },
  {
    family: "Neutral & Slate",
    colors: [
      { label: "Charcoal", hex: "#334155" },
      { label: "Slate", hex: "#64748b" },
      { label: "Steel Gray", hex: "#94a3b8" },
      { label: "Cool Gray", hex: "#6b7280" },
    ],
  },
];

export const AVAILABLE_ACCENTS: { label: string; hex: string }[] = EXPANDED_PALETTE.flatMap((f) => f.colors);

// ── COLOR CONVERSION & CONTRAST UTILITIES ──────────────────────────────────

export function normalizeHex(input: string): string {
  let h = input.trim().toLowerCase();
  if (!h.startsWith("#")) h = `#${h}`;
  if (/^#[0-9a-f]{3}$/.test(h)) {
    h = `#${h[1]}${h[1]}${h[2]}${h[2]}${h[3]}${h[3]}`;
  }
  return h;
}

export function isValidHex(hex: string): boolean {
  if (!hex || typeof hex !== "string") return false;
  const h = hex.trim();
  return /^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(h);
}

export function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  if (!isValidHex(hex)) return null;
  const h = normalizeHex(hex);
  const r = parseInt(h.slice(1, 3), 16);
  const g = parseInt(h.slice(3, 5), 16);
  const b = parseInt(h.slice(5, 7), 16);
  return { r, g, b };
}

export function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  const toHex = (n: number) => clamp(n).toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function isValidRgb(r: number, g: number, b: number): boolean {
  return Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b) && r >= 0 && r <= 255 && g >= 0 && g <= 255 && b >= 0 && b <= 255;
}

export function rgbToHsl(r: number, g: number, b: number): { h: number; s: number; l: number } {
  const rNorm = r / 255;
  const gNorm = g / 255;
  const bNorm = b / 255;
  const max = Math.max(rNorm, gNorm, bNorm);
  const min = Math.min(rNorm, gNorm, bNorm);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rNorm:
        h = (gNorm - bNorm) / d + (gNorm < bNorm ? 6 : 0);
        break;
      case gNorm:
        h = (bNorm - rNorm) / d + 2;
        break;
      case bNorm:
        h = (rNorm - gNorm) / d + 4;
        break;
    }
    h /= 6;
  }

  return {
    h: Math.round(h * 360),
    s: Math.round(s * 100),
    l: Math.round(l * 100),
  };
}

export function hslToRgb(h: number, s: number, l: number): { r: number; g: number; b: number } {
  const hNorm = (h % 360) / 360;
  const sNorm = Math.max(0, Math.min(100, s)) / 100;
  const lNorm = Math.max(0, Math.min(100, l)) / 100;

  if (sNorm === 0) {
    const val = Math.round(lNorm * 255);
    return { r: val, g: val, b: val };
  }

  const hue2rgb = (p: number, q: number, t: number) => {
    let tAdj = t;
    if (tAdj < 0) tAdj += 1;
    if (tAdj > 1) tAdj -= 1;
    if (tAdj < 1 / 6) return p + (q - p) * 6 * tAdj;
    if (tAdj < 1 / 2) return q;
    if (tAdj < 2 / 3) return p + (q - p) * (2 / 3 - tAdj) * 6;
    return p;
  };

  const q = lNorm < 0.5 ? lNorm * (1 + sNorm) : lNorm + sNorm - lNorm * sNorm;
  const p = 2 * lNorm - q;

  const r = Math.round(hue2rgb(p, q, hNorm + 1 / 3) * 255);
  const g = Math.round(hue2rgb(p, q, hNorm) * 255);
  const b = Math.round(hue2rgb(p, q, hNorm - 1 / 3) * 255);

  return { r, g, b };
}

export function isValidHsl(h: number, s: number, l: number): boolean {
  return Number.isFinite(h) && Number.isFinite(s) && Number.isFinite(l) && h >= 0 && h <= 360 && s >= 0 && s <= 100 && l >= 0 && l <= 100;
}

/**
 * Calculates WCAG relative luminance to choose high-contrast text foreground.
 */
export function getContrastColor(hex: string): string {
  const rgb = hexToRgb(hex);
  if (!rgb) return "#ffffff";
  const sRGB = [rgb.r / 255, rgb.g / 255, rgb.b / 255].map((val) =>
    val <= 0.03928 ? val / 12.92 : Math.pow((val + 0.055) / 1.055, 2.4)
  );
  const luminance = 0.2126 * sRGB[0] + 0.7152 * sRGB[1] + 0.0722 * sRGB[2];
  return luminance > 0.45 ? "#0f172a" : "#ffffff";
}

export function generateThemeColors(accentHex: string): {
  accent: string;
  textOnAccent: string;
  bgSubtle: string;
  borderSubtle: string;
} {
  const norm = isValidHex(accentHex) ? normalizeHex(accentHex) : "#3b82f6";
  const rgb = hexToRgb(norm) || { r: 59, g: 130, b: 246 };
  return {
    accent: norm,
    textOnAccent: getContrastColor(norm),
    bgSubtle: `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.15)`,
    borderSubtle: `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.32)`,
  };
}

export function getIconComponent(iconName?: string): LucideIcon {
  if (!iconName) return Database;
  const found = AVAILABLE_ICONS.find((i) => i.name.toLowerCase() === iconName.toLowerCase());
  return found ? found.icon : Database;
}

export interface ResolvedTheme {
  icon: LucideIcon;
  iconName: string;
  customIconDataUrl: string | null;
  accent: string;
  textOnAccent: string;
  bgSubtle: string;
  borderSubtle: string;
  label: string;
  recentColors: string[];
  favoriteColors: string[];
}

export function resolveProjectTheme(project: Partial<RegistryProjectEntry> | null | undefined): ResolvedTheme {
  const theme = project?.theme;
  const recentColors = Array.isArray(theme?.recentColors) ? theme.recentColors : [];
  const favoriteColors = Array.isArray(theme?.favoriteColors) ? theme.favoriteColors : [];
  const customIconDataUrl = typeof theme?.customIconDataUrl === "string" && theme.customIconDataUrl ? theme.customIconDataUrl : null;

  if (theme) {
    if (theme.preset) {
      const preset = THEME_PRESETS.find((p) => p.id.toLowerCase() === theme.preset?.toLowerCase());
      if (preset) {
        const colors = generateThemeColors(preset.accent);
        return {
          icon: getIconComponent(preset.iconName),
          iconName: preset.iconName,
          customIconDataUrl,
          accent: colors.accent,
          textOnAccent: colors.textOnAccent,
          bgSubtle: colors.bgSubtle,
          borderSubtle: colors.borderSubtle,
          label: theme.name || preset.label,
          recentColors,
          favoriteColors,
        };
      }
    }
    const accent = theme.accent || "#3b82f6";
    const iconName = theme.icon || "database";
    const colors = generateThemeColors(accent);
    return {
      icon: getIconComponent(iconName),
      iconName,
      customIconDataUrl,
      accent: colors.accent,
      textOnAccent: colors.textOnAccent,
      bgSubtle: colors.bgSubtle,
      borderSubtle: colors.borderSubtle,
      label: theme.name || project?.projectName || "Custom Theme",
      recentColors,
      favoriteColors,
    };
  }

  // Automatic heuristic based on project name if no theme explicitly set
  const name = (project?.projectName || "").toLowerCase();
  for (const preset of THEME_PRESETS) {
    if (name.includes(preset.id) || name.includes(preset.label.toLowerCase())) {
      const colors = generateThemeColors(preset.accent);
      return {
        icon: getIconComponent(preset.iconName),
        iconName: preset.iconName,
        customIconDataUrl: null,
        accent: colors.accent,
        textOnAccent: colors.textOnAccent,
        bgSubtle: colors.bgSubtle,
        borderSubtle: colors.borderSubtle,
        label: preset.label,
        recentColors: [],
        favoriteColors: [],
      };
    }
  }

  // Default neutral theme
  const defaultColors = generateThemeColors("#3b82f6");
  return {
    icon: Database,
    iconName: "database",
    customIconDataUrl: null,
    accent: defaultColors.accent,
    textOnAccent: defaultColors.textOnAccent,
    bgSubtle: defaultColors.bgSubtle,
    borderSubtle: defaultColors.borderSubtle,
    label: project?.projectName || "Default",
    recentColors: [],
    favoriteColors: [],
  };
}
