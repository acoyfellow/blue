// GP-16: Inbound Voice Notes, Screenshots & Files (chat.db attachment ingestion).
import { homedir } from "node:os";

export type InboundMediaKind = "voice_note" | "image" | "video" | "document" | "other";

export interface InboundAttachment {
  filename: string;
  resolvedPath: string;
  mimeType: string;
  totalBytes: number;
  kind: InboundMediaKind;
}

export function expandTildePath(p: string, home = homedir()): string {
  if (!p) return "";
  if (p.startsWith("~/")) return home + p.slice(1);
  return p;
}

export function classifyInboundAttachment(
  filename: string,
  mimeType: string,
  totalBytes = 0,
  home = homedir(),
): InboundAttachment {
  const mime = (mimeType || "").toLowerCase();
  const lower = (filename || "").toLowerCase();
  let kind: InboundMediaKind = "other";

  if (mime.startsWith("audio/") || /\.(caf|m4a|mp3|wav|ogg|opus)$/i.test(lower)) {
    kind = "voice_note";
  } else if (mime.startsWith("image/") || /\.(png|jpe?g|heic|webp|gif)$/i.test(lower)) {
    kind = "image";
  } else if (mime.startsWith("video/") || /\.(mov|mp4|m4v)$/i.test(lower)) {
    kind = "video";
  } else if (
    mime === "application/pdf" ||
    mime.startsWith("text/") ||
    /\.(pdf|txt|md|json|csv|ts|js|py|vcf|ics)$/i.test(lower)
  ) {
    kind = "document";
  }

  return {
    filename,
    resolvedPath: expandTildePath(filename, home),
    mimeType: mime || "application/octet-stream",
    totalBytes,
    kind,
  };
}

export function formatInboundMediaContext(attachments: InboundAttachment[], caption: string): string {
  if (attachments.length === 0) return caption;
  const tags = attachments.map(
    (a) => `[Inbound ${a.kind}: ${a.resolvedPath} (${a.mimeType}, ${a.totalBytes} bytes)]`,
  );
  return caption.trim() ? `${tags.join("\n")}\n${caption.trim()}` : tags.join("\n");
}
