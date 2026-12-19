import { FileSpreadsheet, FileText, Presentation, type LucideIcon } from "lucide-react";

export interface FileKind {
  label: string;
  icon: LucideIcon;
}

const KINDS: Record<string, FileKind> = {
  "application/pdf": { label: "PDF", icon: FileText },
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": {
    label: "Word",
    icon: FileText,
  },
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": {
    label: "Excel",
    icon: FileSpreadsheet,
  },
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": {
    label: "PowerPoint",
    icon: Presentation,
  },
  "text/plain": { label: "Text", icon: FileText },
  "text/markdown": { label: "Markdown", icon: FileText },
};

/** A plain word for the kind of file, so nobody has to read a mime type. */
export function fileKind(mimeType: string): FileKind {
  return KINDS[mimeType] ?? { label: "File", icon: FileText };
}
