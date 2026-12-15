#!/usr/bin/env bun
// GP-22: On-Demand Native Voice-Note Reply (.m4a AAC audio bubble via blue-send-media.sh).
// Usage: bun run scripts/send-voice-note.ts --to +12152601407 --text "Here is the quick summary..." [--dry-run]

import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const args = process.argv.slice(2);
function getFlag(flag: string, fallback = ""): string {
  const idx = args.indexOf(flag);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : fallback;
}

const to = getFlag("--to", process.env.BLUE_OWNER_HANDLE || "");
const text = getFlag("--text", "");
const voice = getFlag("--voice", "Samantha");
const dryRun = args.includes("--dry-run");

if (!text) {
  console.error("Usage: bun run scripts/send-voice-note.ts --to <handle> --text <message> [--dry-run]");
  process.exit(1);
}

if (dryRun) {
  console.log(JSON.stringify({ event: "voice_note_dry_run", to, voice, chars: text.length }));
  process.exit(0);
}

const aiff = "/tmp/blue-voice-note.aiff";
const m4a = "/tmp/blue-voice-note.m4a";

Bun.spawnSync(["/usr/bin/say", "-v", voice, "-r", "190", "-o", aiff, text]);
Bun.spawnSync([
  "/opt/homebrew/bin/ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
  "-i", aiff, "-c:a", "aac", "-b:a", "64k", "-ac", "1", "-ar", "44100", m4a,
]);

if (!existsSync(m4a)) {
  console.error("Failed to synthesize .m4a voice note");
  process.exit(1);
}

const sendMedia = join(homedir(), "blue/native/blue-send-media.sh");
const p = Bun.spawnSync([sendMedia, to, m4a]);
console.log(JSON.stringify({ event: "voice_note_sent", to, m4a, exitCode: p.exitCode }));
if (p.exitCode !== 0) process.exit(p.exitCode ?? 1);
