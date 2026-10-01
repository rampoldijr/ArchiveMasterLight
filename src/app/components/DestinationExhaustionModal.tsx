import React from "react";
import { HardDrive, AlertTriangle, Plus, CheckCircle2, XCircle, ArrowRight, FolderOpen, Trash2, Lock } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "./ui/dialog";
import { Button, Input } from "./ui/design";
import type { DestinationConfig } from "../projectSchema";
import { formatBytes } from "../../engine";

export interface DestinationExhaustionModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectName: string;
  discStartIndex: number;
  totalDiscs: number;
  filesCopied: number;
  totalFiles: number;
  destinations: DestinationConfig[];
  onAddDestination: () => void;
  onPickDestination: (index: number) => void;
  onRemoveDestination: (id: string) => void;
  onUpdateDestinationPath: (index: number, path: string) => void;
  onCommitDestinationPath: (index: number) => void;
  onContinue: () => void;
  onCancel: () => void;
  isContinuing?: boolean;
}

export const DestinationExhaustionModal: React.FC<DestinationExhaustionModalProps> = ({
  open,
  onOpenChange,
  projectName,
  discStartIndex,
  totalDiscs,
  filesCopied,
  totalFiles,
  destinations,
  onAddDestination,
  onPickDestination,
  onRemoveDestination,
  onUpdateDestinationPath,
  onCommitDestinationPath,
  onContinue,
  onCancel,
  isContinuing = false,
}) => {
  // A continuation destination is valid if it is not exhausted, has a non-empty path, and positive usable bytes
  const hasAvailableDestination = destinations.some(
    (d) => d.status !== "exhausted" && d.path && d.path.trim().length > 0 && (d.usableBytes === undefined || d.usableBytes > 0)
  );

  const allConfiguredFull = destinations.length > 0 && destinations.every(
    (d) => d.status === "exhausted" || (d.path && d.path.trim().length > 0 && d.usableBytes !== undefined && d.usableBytes <= 0)
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        hideCloseButton
        onPointerDownOutside={(e) => e.preventDefault()}
        onInteractOutside={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => e.preventDefault()}
        className="sm:max-w-xl bg-surface text-foreground border-border-subtle max-h-[90vh] overflow-y-auto"
      >
        <DialogHeader>
          <div className="flex items-center gap-2.5 text-warning mb-1">
            <AlertTriangle size={20} className="shrink-0" />
            <DialogTitle className="text-h3 font-semibold text-foreground">
              Destination Capacity Limit Reached
            </DialogTitle>
          </div>
          <DialogDescription className="text-foreground-muted text-body text-left">
            Configured destination capacity is exhausted. The project{" "}
            <span className="font-mono font-medium text-foreground">{projectName}</span> has been
            safely paused without data loss or partial writes. Add a new destination folder to continue archiving the remaining discs.
          </DialogDescription>
        </DialogHeader>

        {/* Progress summary card */}
        <div className="rounded-lg border border-border-subtle bg-surface-secondary/40 p-4 space-y-2.5">
          <div className="text-caption uppercase tracking-wider font-semibold text-foreground-muted">
            Preserved Build Progress
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <div className="text-body-sm text-foreground-muted">Discs Completed</div>
              <div className="text-h4 font-bold text-accent">
                {discStartIndex} <span className="text-body text-foreground-muted font-normal">/ {totalDiscs || "?"}</span>
              </div>
            </div>
            <div>
              <div className="text-body-sm text-foreground-muted">Files Archived</div>
              <div className="text-h4 font-bold text-foreground">
                {filesCopied} <span className="text-body text-foreground-muted font-normal">/ {totalFiles || "?"}</span>
              </div>
            </div>
          </div>
          <div className="text-caption text-foreground-muted flex items-center gap-1.5 pt-1 border-t border-border-subtle/50">
            <CheckCircle2 size={14} className="text-success shrink-0" />
            <span>Canonical index and completed discs on prior destination(s) are sealed and preserved.</span>
          </div>
        </div>

        {/* Configured destinations list */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="text-body-sm font-medium text-foreground">
              Destination Folders ({destinations.filter(d => d.path && d.path.trim().length > 0).length})
            </div>
            <Button
              variant="secondary"
              size="sm"
              onClick={onAddDestination}
              className="h-8 gap-1.5 text-caption font-medium"
            >
              <Plus size={14} />
              Add Destination Folder
            </Button>
          </div>

          <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
            {destinations.map((dest, idx) => {
              const isExhausted = dest.status === "exhausted";
              const isFull = isExhausted || (dest.path && dest.usableBytes !== undefined && dest.usableBytes <= 0);
              const hasSpace = !isExhausted && dest.path && dest.usableBytes !== undefined && dest.usableBytes > 0;
              const isLocked = isExhausted || (isFull && discStartIndex > 0);

              return (
                <div
                  key={dest.id || idx}
                  className={`flex flex-col gap-1.5 p-3 rounded-lg border transition-colors ${
                    isFull
                      ? "border-warning/30 bg-warning-subtle/20"
                      : hasSpace
                      ? "border-success/30 bg-success-subtle/20"
                      : "border-border-subtle bg-surface-secondary/20"
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <HardDrive
                      size={16}
                      className={isFull ? "text-warning" : hasSpace ? "text-success" : "text-foreground-muted"}
                    />
                    <span className="font-mono text-caption text-foreground-muted">#{idx + 1}</span>
                    
                    {isLocked ? (
                      /* Sealed / Exhausted destination: rendered as read-only preserved card */
                      <div className="h-8 px-3 rounded-md bg-surface-secondary/80 border border-border-subtle flex items-center font-mono text-body-sm flex-1 text-foreground/90 truncate select-all opacity-85">
                        {dest.path}
                      </div>
                    ) : (
                      /* Active / pending destination: editable input + browse */
                      <Input
                        value={dest.path}
                        onChange={(e) => onUpdateDestinationPath(idx, e.target.value)}
                        onBlur={() => onCommitDestinationPath(idx)}
                        placeholder="e.g. X:\ or /Volumes/Drive2"
                        className="h-8 text-body-sm flex-1 font-mono"
                      />
                    )}

                    {isLocked ? (
                      <span className="inline-flex items-center gap-1 px-2 py-1 rounded bg-warning/20 text-warning text-caption font-medium shrink-0">
                        <Lock size={12} />
                        {isExhausted ? "Exhausted" : "Sealed"}
                      </span>
                    ) : (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => onPickDestination(idx)}
                        className="h-8 w-8 p-0 shrink-0"
                        title="Browse folder"
                      >
                        <FolderOpen size={15} />
                      </Button>
                    )}

                    {!isLocked && destinations.length > 1 && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => onRemoveDestination(dest.id)}
                        className="h-8 w-8 p-0 shrink-0 text-destructive hover:text-destructive"
                        title="Remove destination"
                      >
                        <Trash2 size={15} />
                      </Button>
                    )}
                  </div>

                  <div className="flex items-center justify-between text-caption px-1">
                    {isExhausted ? (
                      <span className="flex items-center gap-1 text-warning font-medium">
                        <XCircle size={12} /> Exhausted for current project · Locked and preserved
                      </span>
                    ) : isFull ? (
                      <span className="flex items-center gap-1 text-warning font-medium">
                        <XCircle size={12} /> Full / Insufficient capacity for next disc · Preserved
                      </span>
                    ) : hasSpace ? (
                      <span className="flex items-center gap-1 text-success font-medium">
                        <CheckCircle2 size={12} /> Usable space: {formatBytes(dest.usableBytes!)} (Free: {formatBytes(dest.freeBytes || 0)})
                      </span>
                    ) : (
                      <span className="text-foreground-muted">
                        {dest.path ? "Validating capacity..." : "Enter or select a new destination folder to continue"}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}

            {allConfiguredFull && (
              <div className="p-3 rounded-lg border border-dashed border-accent/40 bg-accent-subtle/30 flex items-center justify-between">
                <div className="text-caption text-foreground-muted">
                  Click <span className="font-semibold text-accent">Add Destination Folder</span> to append a drive/folder for continuation.
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={onAddDestination}
                  className="h-7 gap-1 text-caption font-medium"
                >
                  <Plus size={13} />
                  Add Folder
                </Button>
              </div>
            )}
          </div>
        </div>

        <DialogFooter className="gap-2 sm:gap-0 pt-2 border-t border-border-subtle">
          <Button
            variant="secondary"
            onClick={onCancel}
            disabled={isContinuing}
            className="w-full sm:w-auto"
          >
            Keep Paused & Close
          </Button>
          <Button
            variant="primary"
            onClick={onContinue}
            disabled={!hasAvailableDestination || isContinuing}
            className="w-full sm:w-auto gap-1.5"
          >
            {isContinuing ? (
              "Refreshing & Resuming..."
            ) : (
              <>
                <span>Continue Build</span>
                <ArrowRight size={16} />
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default DestinationExhaustionModal;
