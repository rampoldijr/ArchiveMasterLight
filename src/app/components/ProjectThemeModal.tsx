import React, { useState, useEffect, useRef } from "react";
import {
  Palette,
  Check,
  RotateCcw,
  Upload,
  Trash2,
  Plus,
  X,
  AlertCircle,
} from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";
import { Button } from "./ui/design";
import {
  THEME_PRESETS,
  AVAILABLE_ICONS,
  EXPANDED_PALETTE,
  resolveProjectTheme,
  getIconComponent,
  generateThemeColors,
  hexToRgb,
  rgbToHex,
  rgbToHsl,
  hslToRgb,
  isValidHex,
  isValidRgb,
  isValidHsl,
  normalizeHex,
  type ThemePreset,
} from "./projectThemes";
import type { ProjectTheme, RegistryProjectEntry } from "../../types/electron";

interface ProjectThemeModalProps {
  open: boolean;
  project: RegistryProjectEntry | null;
  onClose: () => void;
  onSave: (indexPath: string, theme: ProjectTheme | null) => Promise<void>;
}

const MAX_ICON_SIZE_BYTES = 500 * 1024; // 500 KB hard limit
const RECOMMENDED_ICON_SIZE_BYTES = 100 * 1024; // 100 KB recommended limit

export default function ProjectThemeModal({ open, project, onClose, onSave }: ProjectThemeModalProps) {
  const [selectedPreset, setSelectedPreset] = useState<string | null>(null);
  const [customName, setCustomName] = useState<string>("");
  const [customIcon, setCustomIcon] = useState<string>("database");
  const [customIconDataUrl, setCustomIconDataUrl] = useState<string | null>(null);
  const [customIconInfo, setCustomIconInfo] = useState<{ name: string; size: number; type: string } | null>(null);
  const [iconError, setIconError] = useState<string | null>(null);

  const [customAccent, setCustomAccent] = useState<string>("#3b82f6");
  const [colorFormat, setColorFormat] = useState<"hex" | "rgb" | "hsl">("hex");
  const [hexInput, setHexInput] = useState<string>("#3b82f6");
  const [rgbInput, setRgbInput] = useState<{ r: number; g: number; b: number }>({ r: 59, g: 130, b: 246 });
  const [hslInput, setHslInput] = useState<{ h: number; s: number; l: number }>({ h: 217, s: 91, l: 60 });
  const [colorError, setColorError] = useState<string | null>(null);

  const [favoriteColors, setFavoriteColors] = useState<string[]>([]);
  const [recentColors, setRecentColors] = useState<string[]>([]);

  const [isCustomMode, setIsCustomMode] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (project && open) {
      if (project.theme) {
        const t = project.theme;
        const initAccent = t.accent || "#3b82f6";
        setSelectedPreset(t.preset || null);
        setIsCustomMode(!t.preset);
        setCustomName(t.name || "");
        setCustomIcon(t.icon || "database");
        setCustomIconDataUrl(t.customIconDataUrl || null);
        setCustomIconInfo(t.customIconDataUrl ? { name: "Custom Icon", size: 0, type: "image" } : null);
        setIconError(null);
        setCustomAccent(initAccent);
        updateColorInputs(initAccent);
        setFavoriteColors(Array.isArray(t.favoriteColors) ? t.favoriteColors : []);
        setRecentColors(Array.isArray(t.recentColors) ? t.recentColors : []);
      } else {
        const resolved = resolveProjectTheme(project);
        setSelectedPreset(null);
        setIsCustomMode(false);
        setCustomName("");
        setCustomIcon(resolved.iconName);
        setCustomIconDataUrl(null);
        setCustomIconInfo(null);
        setIconError(null);
        setCustomAccent(resolved.accent);
        updateColorInputs(resolved.accent);
        setFavoriteColors([]);
        setRecentColors([]);
      }
    }
  }, [project, open]);

  const updateColorInputs = (hex: string) => {
    const valid = isValidHex(hex);
    if (valid) {
      const normHex = normalizeHex(hex);
      setHexInput(normHex);
      const rgb = hexToRgb(normHex);
      if (rgb) {
        setRgbInput(rgb);
        setHslInput(rgbToHsl(rgb.r, rgb.g, rgb.b));
      }
      setColorError(null);
    }
  };

  const handleApplyColor = (hex: string) => {
    if (!isValidHex(hex)) return;
    const norm = normalizeHex(hex);
    setCustomAccent(norm);
    updateColorInputs(norm);
    setIsCustomMode(true);
    setSelectedPreset(null);
  };

  const handleHexChange = (val: string) => {
    setHexInput(val);
    if (isValidHex(val)) {
      const norm = normalizeHex(val);
      setCustomAccent(norm);
      const rgb = hexToRgb(norm);
      if (rgb) {
        setRgbInput(rgb);
        setHslInput(rgbToHsl(rgb.r, rgb.g, rgb.b));
      }
      setColorError(null);
      setIsCustomMode(true);
      setSelectedPreset(null);
    } else {
      setColorError("Invalid HEX format (use e.g. #0A66ED)");
    }
  };

  const handleRgbChange = (r: number, g: number, b: number) => {
    setRgbInput({ r, g, b });
    if (isValidRgb(r, g, b)) {
      const hex = rgbToHex(r, g, b);
      setCustomAccent(hex);
      setHexInput(hex);
      setHslInput(rgbToHsl(r, g, b));
      setColorError(null);
      setIsCustomMode(true);
      setSelectedPreset(null);
    } else {
      setColorError("RGB values must be between 0 and 255");
    }
  };

  const handleHslChange = (h: number, s: number, l: number) => {
    setHslInput({ h, s, l });
    if (isValidHsl(h, s, l)) {
      const rgb = hslToRgb(h, s, l);
      const hex = rgbToHex(rgb.r, rgb.g, rgb.b);
      setCustomAccent(hex);
      setHexInput(hex);
      setRgbInput(rgb);
      setColorError(null);
      setIsCustomMode(true);
      setSelectedPreset(null);
    } else {
      setColorError("H must be 0-360, S and L must be 0-100");
    }
  };

  const handleAddFavorite = () => {
    if (!isValidHex(customAccent)) return;
    const norm = normalizeHex(customAccent);
    if (!favoriteColors.includes(norm)) {
      setFavoriteColors((prev) => [...prev, norm]);
    }
  };

  const handleRemoveFavorite = (hex: string) => {
    setFavoriteColors((prev) => prev.filter((c) => c.toLowerCase() !== hex.toLowerCase()));
  };

  const handleSelectPreset = (preset: ThemePreset) => {
    setSelectedPreset(preset.id);
    setIsCustomMode(false);
    setCustomIcon(preset.iconName);
    setCustomIconDataUrl(null);
    setCustomIconInfo(null);
    setIconError(null);
    setCustomAccent(preset.accent);
    updateColorInputs(preset.accent);
    setCustomName(preset.label);
  };

  const handleIconFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Validate type
    const validTypes = ["image/png", "image/jpeg", "image/jpg", "image/svg+xml", "image/x-icon", "image/vnd.microsoft.icon"];
    const ext = file.name.split(".").pop()?.toLowerCase();
    const validExts = ["png", "jpg", "jpeg", "svg", "ico"];
    if (!validTypes.includes(file.type) && (!ext || !validExts.includes(ext))) {
      setIconError("Unsupported format. Please select a PNG, JPG, JPEG, SVG, or ICO file.");
      return;
    }

    // Validate size limit
    if (file.size > MAX_ICON_SIZE_BYTES) {
      setIconError(`File size (${(file.size / 1024).toFixed(1)} KB) exceeds the maximum limit of 500 KB.`);
      return;
    }

    setIconError(null);
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      setCustomIconDataUrl(dataUrl);
      setCustomIconInfo({
        name: file.name,
        size: file.size,
        type: file.type || ext?.toUpperCase() || "Image",
      });
      setIsCustomMode(true);
      setSelectedPreset(null);
    };
    reader.readAsDataURL(file);
  };

  const handleRemoveCustomIcon = () => {
    setCustomIconDataUrl(null);
    setCustomIconInfo(null);
    setIconError(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleSave = async () => {
    if (!project) return;
    setSaving(true);
    try {
      // Add current accent to recent colors
      const normAccent = normalizeHex(customAccent);
      const updatedRecents = [normAccent, ...recentColors.filter((c) => c.toLowerCase() !== normAccent.toLowerCase())].slice(0, 8);

      let theme: ProjectTheme | null = null;
      if (isCustomMode) {
        theme = {
          name: customName.trim() || undefined,
          icon: customIconDataUrl ? undefined : customIcon,
          customIconDataUrl: customIconDataUrl || undefined,
          accent: normAccent,
          recentColors: updatedRecents,
          favoriteColors,
        };
      } else if (selectedPreset) {
        theme = {
          preset: selectedPreset,
          name: customName.trim() || undefined,
          icon: customIconDataUrl ? undefined : customIcon,
          customIconDataUrl: customIconDataUrl || undefined,
          accent: normAccent,
          recentColors: updatedRecents,
          favoriteColors,
        };
      }
      await onSave(project.indexPath, theme);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    if (!project) return;
    setSaving(true);
    try {
      await onSave(project.indexPath, null);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  // Live preview calculations
  const themeColors = generateThemeColors(customAccent);
  const PreviewIcon = getIconComponent(customIcon);

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="sm:max-w-xl max-h-[90vh] overflow-y-auto bg-surface text-foreground border-border-subtle p-6">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg">
            <Palette size={20} className="text-accent" />
            Project Visual Identity
          </DialogTitle>
          <DialogDescription className="text-foreground-muted">
            Configure custom icons, color palettes, and visual identity for{" "}
            <strong className="text-foreground">{project?.projectName}</strong>.
          </DialogDescription>
        </DialogHeader>

        {/* ── LIVE PREVIEW CARD ────────────────────────────────────────── */}
        <div
          className="rounded-xl border p-4 space-y-3 shadow-sm transition-all"
          style={{
            backgroundColor: themeColors.bgSubtle,
            borderColor: themeColors.borderSubtle,
          }}
        >
          <div className="text-caption font-medium uppercase tracking-wider text-foreground-subtle flex items-center justify-between">
            <span>Project Identity Preview</span>
            <span
              className="px-2 py-0.5 rounded-full text-caption font-mono font-medium border"
              style={{
                backgroundColor: themeColors.accent,
                color: themeColors.textOnAccent,
                borderColor: themeColors.borderSubtle,
              }}
            >
              {customName.trim() || (selectedPreset ? `Preset: ${selectedPreset}` : "Custom Identity")}
            </span>
          </div>

          <div className="flex items-center gap-3.5">
            <div
              className="flex size-12 shrink-0 items-center justify-center rounded-xl border shadow-sm overflow-hidden p-1.5 transition-colors"
              style={{
                backgroundColor: themeColors.bgSubtle,
                borderColor: themeColors.borderSubtle,
                color: themeColors.accent,
              }}
            >
              {customIconDataUrl ? (
                <img
                  src={customIconDataUrl}
                  alt="Custom project icon preview"
                  className="size-full object-contain"
                />
              ) : (
                <PreviewIcon size={24} />
              )}
            </div>

            <div className="min-w-0 flex-1">
              <div className="font-bold text-body text-foreground truncate">{project?.projectName || "Sample Project"}</div>
              <div className="text-caption font-mono text-foreground-muted truncate">
                {project?.discCount || 1} disc{(project?.discCount || 1) === 1 ? "" : "s"} · {project?.fileCount || 0} files
              </div>
            </div>
          </div>
        </div>

        {/* ── BUILT-IN PRESETS ────────────────────────────────────────── */}
        <div className="space-y-2 pt-1">
          <div className="text-caption font-medium uppercase tracking-wider text-foreground-subtle">
            Built-in Identity Presets
          </div>
          <div className="grid grid-cols-4 gap-2">
            {THEME_PRESETS.map((p) => {
              const IconComp = getIconComponent(p.iconName);
              const isSelected = !isCustomMode && selectedPreset === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => handleSelectPreset(p)}
                  className={`flex flex-col items-center gap-1.5 rounded-lg border p-2 text-center transition-all ${
                    isSelected
                      ? "ring-2 ring-offset-1 ring-accent font-semibold"
                      : "border-border-subtle bg-surface-secondary/40 hover:bg-surface-secondary"
                  }`}
                  style={{
                    borderColor: isSelected ? p.accent : undefined,
                    backgroundColor: isSelected ? p.bgSubtle : undefined,
                  }}
                >
                  <div className="flex size-7 items-center justify-center rounded-md" style={{ color: p.accent }}>
                    <IconComp size={16} />
                  </div>
                  <span className="text-caption font-mono truncate w-full" style={{ color: isSelected ? p.accent : undefined }}>
                    {p.label}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* ── CUSTOM IDENTITY CONTROLS ─────────────────────────────────── */}
        <div className="space-y-4 pt-3 border-t border-border-subtle">
          <div className="flex items-center justify-between">
            <div className="text-caption font-medium uppercase tracking-wider text-foreground-subtle">
              Custom Icon & Accent Customizer
            </div>
            <button
              type="button"
              onClick={() => {
                setIsCustomMode(true);
                setSelectedPreset(null);
              }}
              className={`text-caption font-mono px-2 py-0.5 rounded border transition-colors ${
                isCustomMode
                  ? "bg-accent-subtle/40 border-accent text-accent font-semibold"
                  : "border-border-subtle text-foreground-muted hover:text-foreground"
              }`}
            >
              {isCustomMode ? "Custom Mode Active" : "Enable Custom Mode"}
            </button>
          </div>

          <div className="space-y-4 rounded-lg border border-border-subtle bg-surface-secondary/20 p-3.5">
            {/* Custom Label */}
            <div>
              <label className="block text-caption font-medium text-foreground-subtle mb-1">
                Custom Identity / Category Label
              </label>
              <input
                type="text"
                value={customName}
                onChange={(e) => {
                  setCustomName(e.target.value);
                  setIsCustomMode(true);
                  setSelectedPreset(null);
                }}
                placeholder="e.g. Corporate Archive, Photos 2026, Tax Documents..."
                className="w-full bg-surface-secondary border border-border-subtle rounded-md px-2.5 py-1.5 text-caption text-foreground font-mono placeholder:text-foreground-muted/50 focus:outline-none focus:border-accent"
              />
            </div>

            {/* ── CUSTOM PROJECT ICON SECTION ─────────────────────────── */}
            <div className="space-y-2 border-t border-border-subtle/60 pt-2">
              <label className="block text-caption font-medium text-foreground-subtle">Project Icon</label>

              {/* Custom Image Upload & Status */}
              <div className="rounded-lg border border-border-subtle bg-surface p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-caption font-medium text-foreground">Upload Custom Icon / Logo</span>
                  <span className="text-[11px] font-mono text-foreground-subtle">
                    Recommended: &le;100 KB (PNG, JPG, SVG, ICO)
                  </span>
                </div>

                <div className="flex items-center gap-3">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".png,.jpg,.jpeg,.svg,.ico,image/png,image/jpeg,image/svg+xml,image/x-icon,image/vnd.microsoft.icon"
                    onChange={handleIconFileSelect}
                    className="hidden"
                    id="project-icon-file-input"
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => fileInputRef.current?.click()}
                    className="font-mono text-caption"
                  >
                    <Upload size={13} />
                    Browse Image…
                  </Button>

                  {customIconDataUrl && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={handleRemoveCustomIcon}
                      className="font-mono text-caption text-error hover:bg-error-subtle/20"
                    >
                      <Trash2 size={13} />
                      Remove Custom Icon
                    </Button>
                  )}
                </div>

                {customIconInfo && customIconDataUrl && (
                  <div className="flex items-center gap-2.5 p-2 rounded bg-surface-secondary/50 border border-border-subtle text-caption font-mono">
                    <div className="size-8 rounded border border-border-subtle bg-surface p-1 flex items-center justify-center shrink-0">
                      <img src={customIconDataUrl} alt="Icon thumbnail" className="size-full object-contain" />
                    </div>
                    <div className="min-w-0 flex-1 text-[11px]">
                      <div className="font-semibold text-foreground truncate">{customIconInfo.name}</div>
                      <div className="text-foreground-muted">
                        Format: {customIconInfo.type} {customIconInfo.size > 0 && `· ${(customIconInfo.size / 1024).toFixed(1)} KB`}
                        {customIconInfo.size > RECOMMENDED_ICON_SIZE_BYTES && (
                          <span className="text-warning ml-1.5">(Above 100 KB recommended)</span>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {iconError && (
                  <div className="flex items-center gap-1.5 text-[11px] font-mono text-error bg-error-subtle/20 border border-error/30 p-2 rounded">
                    <AlertCircle size={13} className="shrink-0" />
                    <span>{iconError}</span>
                  </div>
                )}
              </div>

              {/* Standard Icon Grid (used when custom icon is not uploaded) */}
              <div className="space-y-1">
                <span className="text-[11px] font-mono text-foreground-subtle">Or pick a standard symbol:</span>
                <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto p-1.5 border border-border-subtle rounded-md bg-surface">
                  {AVAILABLE_ICONS.map((ic) => {
                    const IcComponent = ic.icon;
                    const isSelected = !customIconDataUrl && customIcon === ic.name;
                    return (
                      <button
                        key={ic.name}
                        type="button"
                        onClick={() => {
                          setCustomIcon(ic.name);
                          setCustomIconDataUrl(null);
                          setCustomIconInfo(null);
                          setIsCustomMode(true);
                          setSelectedPreset(null);
                        }}
                        title={ic.label}
                        className={`size-7 flex items-center justify-center rounded transition-colors ${
                          isSelected
                            ? "bg-accent text-white shadow-sm"
                            : "text-foreground-muted hover:bg-surface-hover hover:text-foreground"
                        }`}
                      >
                        <IcComponent size={14} />
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* ── EXPANDED ACCENT COLOR SECTION ───────────────────────── */}
            <div className="space-y-3 border-t border-border-subtle/60 pt-2">
              <div className="flex items-center justify-between">
                <label className="block text-caption font-medium text-foreground-subtle">
                  Accent Color & Brand Identity
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={customAccent}
                    onChange={(e) => handleApplyColor(e.target.value)}
                    className="size-6 cursor-pointer rounded border border-border-subtle p-0 bg-transparent"
                    title="Open System Color Picker"
                  />
                  <span className="text-caption font-mono text-foreground font-semibold uppercase">{customAccent}</span>
                </div>
              </div>

              {/* Palette Categories Grid */}
              <div className="space-y-2">
                {EXPANDED_PALETTE.map((fam) => (
                  <div key={fam.family} className="flex items-center gap-2">
                    <span className="text-[11px] font-mono text-foreground-subtle w-24 shrink-0 truncate">
                      {fam.family}
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {fam.colors.map((c) => {
                        const isSelected = customAccent.toLowerCase() === c.hex.toLowerCase();
                        return (
                          <button
                            key={c.hex}
                            type="button"
                            onClick={() => handleApplyColor(c.hex)}
                            title={`${c.label} (${c.hex})`}
                            className={`size-5 rounded-full border transition-transform flex items-center justify-center ${
                              isSelected ? "scale-110 border-white ring-2 ring-accent shadow" : "border-transparent hover:scale-110"
                            }`}
                            style={{ backgroundColor: c.hex }}
                          >
                            {isSelected && <Check size={10} className="text-white" strokeWidth={3} />}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>

              {/* Color Format Inputs (HEX / RGB / HSL) */}
              <div className="rounded-lg border border-border-subtle bg-surface p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-caption font-medium text-foreground">Direct Color Specification</span>
                  <div className="inline-flex rounded border border-border-subtle p-0.5 text-[11px] font-mono">
                    <button
                      type="button"
                      onClick={() => setColorFormat("hex")}
                      className={`px-1.5 py-0.5 rounded ${colorFormat === "hex" ? "bg-accent text-white" : "text-foreground-muted"}`}
                    >
                      HEX
                    </button>
                    <button
                      type="button"
                      onClick={() => setColorFormat("rgb")}
                      className={`px-1.5 py-0.5 rounded ${colorFormat === "rgb" ? "bg-accent text-white" : "text-foreground-muted"}`}
                    >
                      RGB
                    </button>
                    <button
                      type="button"
                      onClick={() => setColorFormat("hsl")}
                      className={`px-1.5 py-0.5 rounded ${colorFormat === "hsl" ? "bg-accent text-white" : "text-foreground-muted"}`}
                    >
                      HSL
                    </button>
                  </div>
                </div>

                {colorFormat === "hex" && (
                  <div>
                    <input
                      type="text"
                      value={hexInput}
                      onChange={(e) => handleHexChange(e.target.value)}
                      placeholder="#0A66ED"
                      className="w-full bg-surface-secondary border border-border-subtle rounded px-2 py-1 text-caption font-mono uppercase text-foreground focus:outline-none focus:border-accent"
                    />
                  </div>
                )}

                {colorFormat === "rgb" && (
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="text-[10px] font-mono text-foreground-subtle">R (0-255)</label>
                      <input
                        type="number"
                        min={0}
                        max={255}
                        value={rgbInput.r}
                        onChange={(e) => handleRgbChange(Number(e.target.value), rgbInput.g, rgbInput.b)}
                        className="w-full bg-surface-secondary border border-border-subtle rounded px-2 py-1 text-caption font-mono text-foreground focus:outline-none focus:border-accent"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] font-mono text-foreground-subtle">G (0-255)</label>
                      <input
                        type="number"
                        min={0}
                        max={255}
                        value={rgbInput.g}
                        onChange={(e) => handleRgbChange(rgbInput.r, Number(e.target.value), rgbInput.b)}
                        className="w-full bg-surface-secondary border border-border-subtle rounded px-2 py-1 text-caption font-mono text-foreground focus:outline-none focus:border-accent"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] font-mono text-foreground-subtle">B (0-255)</label>
                      <input
                        type="number"
                        min={0}
                        max={255}
                        value={rgbInput.b}
                        onChange={(e) => handleRgbChange(rgbInput.r, rgbInput.g, Number(e.target.value))}
                        className="w-full bg-surface-secondary border border-border-subtle rounded px-2 py-1 text-caption font-mono text-foreground focus:outline-none focus:border-accent"
                      />
                    </div>
                  </div>
                )}

                {colorFormat === "hsl" && (
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="text-[10px] font-mono text-foreground-subtle">H (0-360°)</label>
                      <input
                        type="number"
                        min={0}
                        max={360}
                        value={hslInput.h}
                        onChange={(e) => handleHslChange(Number(e.target.value), hslInput.s, hslInput.l)}
                        className="w-full bg-surface-secondary border border-border-subtle rounded px-2 py-1 text-caption font-mono text-foreground focus:outline-none focus:border-accent"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] font-mono text-foreground-subtle">S (0-100%)</label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={hslInput.s}
                        onChange={(e) => handleHslChange(hslInput.h, Number(e.target.value), hslInput.l)}
                        className="w-full bg-surface-secondary border border-border-subtle rounded px-2 py-1 text-caption font-mono text-foreground focus:outline-none focus:border-accent"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] font-mono text-foreground-subtle">L (0-100%)</label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={hslInput.l}
                        onChange={(e) => handleHslChange(hslInput.h, hslInput.s, Number(e.target.value))}
                        className="w-full bg-surface-secondary border border-border-subtle rounded px-2 py-1 text-caption font-mono text-foreground focus:outline-none focus:border-accent"
                      />
                    </div>
                  </div>
                )}

                {colorError && (
                  <div className="text-[11px] font-mono text-error flex items-center gap-1">
                    <AlertCircle size={12} /> {colorError}
                  </div>
                )}
              </div>

              {/* Favorites & Recent Colors */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                {/* Favorites */}
                <div className="rounded-lg border border-border-subtle bg-surface p-2.5 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-caption font-medium text-foreground">Custom Favorites</span>
                    <button
                      type="button"
                      onClick={handleAddFavorite}
                      className="text-[11px] font-mono text-accent hover:underline flex items-center gap-0.5"
                    >
                      <Plus size={11} /> Save Current
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 min-h-6">
                    {favoriteColors.map((fav) => (
                      <div key={fav} className="relative group">
                        <button
                          type="button"
                          onClick={() => handleApplyColor(fav)}
                          title={`Favorite: ${fav}`}
                          className="size-5 rounded-full border border-border-subtle hover:scale-110 transition-transform"
                          style={{ backgroundColor: fav }}
                        />
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRemoveFavorite(fav);
                          }}
                          className="absolute -top-1 -right-1 size-3 bg-surface border rounded-full text-foreground-muted hover:text-error flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                          title="Remove favorite"
                        >
                          <X size={8} />
                        </button>
                      </div>
                    ))}
                    {favoriteColors.length === 0 && (
                      <span className="text-[11px] font-mono text-foreground-muted">No favorite colors saved yet.</span>
                    )}
                  </div>
                </div>

                {/* Recent Colors */}
                <div className="rounded-lg border border-border-subtle bg-surface p-2.5 space-y-1.5">
                  <span className="text-caption font-medium text-foreground">Recent Colors</span>
                  <div className="flex flex-wrap items-center gap-1.5 min-h-6">
                    {recentColors.map((rec) => (
                      <button
                        key={rec}
                        type="button"
                        onClick={() => handleApplyColor(rec)}
                        title={`Recent: ${rec}`}
                        className="size-5 rounded-full border border-border-subtle hover:scale-110 transition-transform"
                        style={{ backgroundColor: rec }}
                      />
                    ))}
                    {recentColors.length === 0 && (
                      <span className="text-[11px] font-mono text-foreground-muted">No recent colors recorded.</span>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <DialogFooter className="flex items-center justify-between gap-2 pt-3 border-t border-border-subtle">
          <Button variant="outline" size="sm" onClick={() => void handleReset()} disabled={saving}>
            <RotateCcw size={12} />
            Reset to Default
          </Button>
          <div className="flex gap-2">
            <Button variant="ghost" size="sm" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button variant="primary" size="sm" onClick={() => void handleSave()} disabled={saving}>
              {saving ? "Saving…" : "Apply Theme"}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
