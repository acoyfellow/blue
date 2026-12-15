#!/usr/bin/env bun
// GP-24: Fail-closed `blue doctor` CLI — verifies macOS/workspace prerequisites in one strict JSON report.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { buildDoctorReport, type DoctorCheck } from "../src/doctor";
import { isLocalCallRecordingEnabled } from "../src/recording-policy";

const checks: DoctorCheck[] = [];

// 1. Spock contract & Alchemy domain
try {
  const spock = JSON.parse(readFileSync("spock.json", "utf8"));
  const domainOk = Boolean(process.env.BLUE_VOICE_DOMAIN || spock.alchemyDomains?.voiceWorker);
  checks.push({
    name: "spock_contract",
    ok: domainOk && Array.isArray(spock.goldenPaths),
    detail: `${spock.goldenPaths?.length ?? 0} golden paths, domain=${spock.alchemyDomains?.voiceWorker}`,
    fix: domainOk ? undefined : "Restore alchemyDomains.voiceWorker in spock.json",
  });
} catch {
  checks.push({ name: "spock_contract", ok: false, detail: "spock.json unreadable", fix: "Run from acoyfellow/blue repo root" });
}

// 2. Opt-in recording policy
checks.push({
  name: "recording_policy",
  ok: true,
  detail: isLocalCallRecordingEnabled() ? "opt-in enabled (BLUE_RECORD_CALLS)" : "disabled by default (privacy-safe)",
});

// 3. macOS-only live host checks
if (process.platform === "darwin") {
  const chatDb = join(homedir(), "Library/Messages/chat.db");
  checks.push({
    name: "messages_chat_db",
    ok: existsSync(chatDb),
    detail: existsSync(chatDb) ? "chat.db present" : "chat.db missing",
    fix: existsSync(chatDb) ? undefined : "Sign into Messages.app and grant Full Disk Access",
  });

  const uxBin = join(homedir(), "blue/native/blue-ux");
  checks.push({
    name: "blue_ux_binary",
    ok: existsSync(uxBin),
    detail: existsSync(uxBin) ? "native/blue-ux compiled" : "native/blue-ux missing",
    fix: existsSync(uxBin) ? undefined : "swiftc native/blue-ux.swift -o native/blue-ux",
  });

  const audioDevices = Bun.spawnSync(["system_profiler", "SPAudioDataType"], { stdout: "pipe" });
  const audioOut = new TextDecoder().decode(audioDevices.stdout);
  const hasHal = audioOut.includes("Blue Ear") && audioOut.includes("Blue Out");
  checks.push({
    name: "blue_audio_hal_driver",
    ok: hasHal,
    detail: hasHal ? "BlueAudio.driver 4-device 1-way HAL active" : "BlueAudio.driver devices not detected",
    fix: hasHal ? undefined : "Run /usr/local/bin/blue-install-driver",
  });

  const cf = Bun.spawnSync(["which", "cloudflared"], { stdout: "pipe" });
  checks.push({
    name: "cloudflared_auth_cli",
    ok: cf.exitCode === 0,
    detail: cf.exitCode === 0 ? "cloudflared installed" : "cloudflared missing",
    fix: cf.exitCode === 0 ? undefined : "brew install cloudflared",
  });
}

const report = buildDoctorReport(checks);
console.log(JSON.stringify(report, null, 2));
if (!report.ok) process.exit(1);
