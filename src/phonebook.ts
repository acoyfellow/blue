// Multi-Agent AI Phonebook — define specialist AI contacts (e.g. Blue, Scout, Ops)
// that can be called individually, conference-called on Group FaceTime, or added to
// the same iMessage group chat on a single Mac.
import { buildVCard, type ContactCardInput } from "./vcard";

export interface AgentContact extends ContactCardInput {
  id: string;
  role: string;
  mention: string; // e.g. "@blue", "@scout", "@ops"
}

export function normalizeMention(name: string): string {
  const clean = name.trim().toLowerCase().replace(/^@+/, "").replace(/[^a-z0-9_-]/g, "");
  return `@${clean || "blue"}`;
}

export function createPhonebook(entries: Array<Omit<AgentContact, "mention"> & { mention?: string }>): AgentContact[] {
  return entries.map((e) => ({
    ...e,
    mention: normalizeMention(e.mention ?? e.id ?? e.name),
  }));
}

export function exportPhonebookVCardBundle(contacts: AgentContact[]): string {
  return contacts
    .map((c) =>
      buildVCard({
        name: c.name,
        handle: c.handle,
        org: c.org ?? "Blue AI Phonebook",
        note: c.note ?? `${c.role} (${c.mention}) — powered by acoyfellow/blue`,
        url: c.url ?? "https://github.com/acoyfellow/blue",
        photoBase64: c.photoBase64,
        photoType: c.photoType,
      }),
    )
    .join("");
}

export function routeGroupMessageToContacts(text: string, contacts: AgentContact[]): AgentContact[] {
  const lower = text.toLowerCase();
  if (/(^|\s)@all\b/.test(lower)) return contacts;
  return contacts.filter((c) => new RegExp(`(^|\\s)${c.mention.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(lower));
}
