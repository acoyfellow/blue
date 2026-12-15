// Detects shared URLs from iOS Share Sheet / Safari / X / GitHub messages.
const URL_RE = /https?:\/\/[^\s<>()]+/i;

export function extractSharedUrl(text: string): { url: string; note: string } | null {
  const m = text.match(URL_RE);
  if (!m) return null;
  const url = m[0].replace(/[.,!?;:]+$/, "");
  const note = text.replace(m[0], "").trim();
  return { url, note };
}
