import { Image, Video, File, FileText, Music, Archive, Folder } from "lucide-react";

export type ViewState = "loading" | "ready" | "unavailable" | "error";

export interface ComparisonFile {
  entry: FileSystemEntry;
  metadata: MetadataResult | null;
  state: ViewState;
  errorMessage: string;
}

export function fileTypeIcon(type: string, size = 16) {
  switch (type) {
    case "image":   return <Image size={size} className="text-info" />;
    case "video":   return <Video size={size} className="text-purple-400" />;
    case "audio":   return <Music size={size} className="text-pink-400" />;
    case "document":return <FileText size={size} className="text-error" />;
    case "code":    return <FileText size={size} className="text-success" />;
    case "archive": return <Archive size={size} className="text-warning" />;
    case "folder":  return <Folder size={size} className="text-warning" />;
    default:        return <File size={size} className="text-foreground-muted" />;
  }
}
