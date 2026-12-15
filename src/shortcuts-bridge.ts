// GP-27: Zero-OAuth Apple Shortcuts & App Intents Bridge (macOS /usr/bin/shortcuts).
// Strictly validates shortcut names (zero shell injection) so Blue can invoke
// HomeKit, Reminders, Notes, Focus Modes, and Calendar with zero cloud OAuth.

export interface ShortcutRequest {
  name: string;
  input?: string;
}

const SAFE_SHORTCUT_RE = /^[A-Za-z0-9 _\-.:/()]{1,80}$/;

export function validateShortcutName(name: string): string | null {
  const s = name.trim();
  if (!SAFE_SHORTCUT_RE.test(s)) return null;
  if (s.includes("..")) return null;
  return s;
}

export function buildShortcutArgs(req: ShortcutRequest): string[] {
  const safe = validateShortcutName(req.name);
  if (!safe) throw new Error(`Invalid shortcut name: ${req.name}`);
  const args = ["run", safe];
  if (req.input && req.input.trim()) {
    args.push("--input-type", "public.utf8-plain-text");
  }
  return args;
}
