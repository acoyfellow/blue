#!/usr/bin/env bun
// Proactive Whisper utility for Ambient Blue:
// Generates an 80ms subtle chime + calm spoken whisper and plays it into Blue Out
// (so it is heard on an open FaceTime AirPods call, NEVER on Mac speakers).
// Usage: bun run scripts/blue-whisper.ts "Heads up, PR 491 is green." [--dry-run]

import { existsSync } from "node:fs";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const text = args.filter((a) => a !== "--dry-run").join(" ").trim();
if (!text) {
  console.error("Usage: bun run scripts/blue-whisper.ts <whisper text> [--dry-run]");
  process.exit(1);
}

const chimePath = "/tmp/blue-whisper-chime.wav";
const speechPath = "/tmp/blue-whisper-speech.aiff";
const outWav = "/tmp/blue-whisper-final.wav";

if (dryRun) {
  console.log(JSON.stringify({ event: "whisper_dry_run", text, device: "Blue Out" }));
  process.exit(0);
}

// 1. Generate 80ms soft sine chime (880Hz fade-out)
Bun.spawnSync([
  "/opt/homebrew/bin/ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
  "-f", "lavfi", "-i", "sine=frequency=880:duration=0.08",
  "-af", "volume=0.18,afade=t=out:st=0.02:d=0.06",
  "-ar", "48000", "-ac", "1", chimePath,
]);

// 2. Synthesize calm whisper text via macOS say
Bun.spawnSync(["/usr/bin/say", "-v", "Samantha", "-r", "185", "-o", speechPath, text]);

// 3. Concatenate chime + 120ms pause + speech -> 48kHz mono WAV
Bun.spawnSync([
  "/opt/homebrew/bin/ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
  "-i", chimePath, "-i", speechPath,
  "-filter_complex", "[0:a]apad=pad_dur=0.12[c];[1:a]aresample=48000,aformat=channel_layouts=mono[s];[c][s]concat=n=2:v=0:a=1[out]",
  "-map", "[out]", outWav,
]);

if (!existsSync(outWav)) {
  console.error("Failed to synthesize whisper audio");
  process.exit(1);
}

console.log(JSON.stringify({ event: "whisper_ready", outWav, text }));
