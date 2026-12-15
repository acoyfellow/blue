// Apple iOS / macOS vCard 3.0 (.vcf) generator so any Blue AI contact can be added
// straight into iPhone Contacts, Favorites, CarPlay, Apple Watch, and Siri in one tap.

export interface ContactCardInput {
  name: string;
  handle: string; // email (e.g. blue@example.com) or phone (+15551234567)
  org?: string;
  note?: string;
  url?: string;
  photoBase64?: string;
  photoType?: "JPEG" | "PNG";
}

function escapeVCard(v: string): string {
  return v.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/;/g, "\\;").replace(/,/g, "\\,");
}

function foldBase64(b64: string): string {
  const clean = b64.replace(/\s+/g, "");
  const chunks: string[] = [];
  for (let i = 0; i < clean.length; i += 72) {
    chunks.push(clean.slice(i, i + 72));
  }
  return chunks.join("\r\n ");
}

export function buildVCard(input: ContactCardInput): string {
  const name = input.name.trim() || "Blue";
  const handle = input.handle.trim();
  const isEmail = handle.includes("@");
  const lines: string[] = [
    "BEGIN:VCARD",
    "VERSION:3.0",
    `N:;${escapeVCard(name)};;;`,
    `FN:${escapeVCard(name)}`,
  ];
  if (input.org) lines.push(`ORG:${escapeVCard(input.org)}`);
  if (isEmail) {
    lines.push(`EMAIL;TYPE=INTERNET,PREF:${handle}`);
  } else if (handle) {
    lines.push(`TEL;TYPE=CELL,VOICE,PREF:${handle}`);
  }
  if (input.url) lines.push(`URL:${input.url}`);
  if (input.note) lines.push(`NOTE:${escapeVCard(input.note)}`);
  if (input.photoBase64) {
    const t = input.photoType ?? "JPEG";
    lines.push(`PHOTO;ENCODING=b;TYPE=${t}:${foldBase64(input.photoBase64)}`);
  }
  lines.push("END:VCARD");
  return lines.join("\r\n") + "\r\n";
}
