import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter
} from "./ui/dialog";
import { Shield, CheckCircle2 } from "lucide-react";
import { type LanguageCode, t } from "../i18n";
import { Button } from "./ui/design";
import appIconUrl from "../../assets/app-icon.png";

interface AboutModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  language: LanguageCode;
  lightEdition?: boolean;
}

export default function AboutModal({ open, onOpenChange, language = "en", lightEdition = false }: AboutModalProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md bg-surface text-foreground border-border-subtle shadow-elevation-3">
        <DialogHeader className="items-center text-center">
          <div className="size-12 rounded-xl bg-accent-subtle border border-accent/30 flex items-center justify-center text-accent mb-2 shadow-sm overflow-hidden p-1">
            <img src={appIconUrl} alt="ArchiveMaster Light" className="size-10 object-contain" />
          </div>
          <DialogTitle className="text-h2 font-bold text-foreground">
            {lightEdition ? "ArchiveMaster Light" : "ArchiveMaster"}
          </DialogTitle>
          <DialogDescription className="text-caption text-foreground-muted">
            {lightEdition ? "ArchiveMaster Light 1.0 · Single-Session Optical Prep" : "Version 2.5.0 · Certified Stable Desktop Release"}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2 text-caption">
          <p className="text-caption text-foreground-muted leading-relaxed text-center">
            {lightEdition
              ? "Prepare and organize file collections up to 250 GB into structured disc folders ready for optical media in a single ephemeral session."
              : (t(language, "aboutAppDesc") || "Organize and archive mixed files into structured folders ready for optical and long-term storage media.")}
          </p>

          <div className="rounded-lg border border-border-subtle bg-surface-secondary/60 p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-foreground-muted font-medium">Edition</span>
              <span className="font-mono text-foreground">{lightEdition ? "ArchiveMaster Light 1.0" : "Desktop Edition"}</span>
            </div>
            {lightEdition && (
              <div className="flex items-center justify-between">
                <span className="text-foreground-muted font-medium">Source Quota</span>
                <span className="font-mono text-accent">250 GB per project</span>
              </div>
            )}
            <div className="flex items-center justify-between">
              <span className="text-foreground-muted font-medium">Developer</span>
              <span className="font-mono text-foreground">ArchiveMaster Team</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-foreground-muted font-medium">Platform</span>
              <span className="font-mono text-foreground">Windows 10 / 11 (x64)</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-foreground-muted font-medium">Core Engine</span>
              <span className="font-mono text-foreground">Electron 33 · Node.js 24 · React 18</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-foreground-muted font-medium">Integrity Authority</span>
              <span className="font-mono text-success flex items-center gap-1">
                <CheckCircle2 size={13} />
                SHA-256 Cryptographic
              </span>
            </div>
            {!lightEdition && (
              <div className="flex items-center justify-between">
                <span className="text-foreground-muted font-medium">Deletion Authority</span>
                <span className="font-mono text-accent">Windows Recycle Bin</span>
              </div>
            )}
          </div>

          <div className="rounded-lg border border-success/20 bg-success-subtle/30 px-3 py-2 text-caption text-foreground-muted flex items-start gap-2">
            <Shield size={16} className="text-success shrink-0 mt-0.5" />
            <span>
              100% Local Processing Guarantee: All file analysis, hashing, and media comparisons run strictly on your device with zero telemetry or cloud transmission.
            </span>
          </div>

          <p className="text-metadata text-foreground-subtle text-center">
            © 2026 ArchiveMaster Team. All rights reserved.
          </p>
        </div>

        <DialogFooter className="sm:justify-center">
          <Button variant="secondary" size="sm" onClick={() => onOpenChange(false)}>
            {t(language, "closeDialog") || "Close"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
