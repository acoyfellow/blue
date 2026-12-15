#!/usr/bin/env bun
// Spock Golden-Path & Hardening Verifier for acoyfellow/blue:
//   Gate 1: Spock contract integrity (all golden-path files + Alchemy domain lock)
//   Gate 2: Live Mac daemon bundle check (bun build --target=bun native/blue-sms-bridge.ts)
//   Gate 3: Full unit test suite (bun test)
// Outputs a verifiable SHA-256 receipt JSON on stdout.

import { existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";

const spock = JSON.parse(readFileSync("spock.json", "utf8"));
const missing: string[] = [];

for (const gp of spock.goldenPaths) {
  for (const f of gp.files) {
    if (!existsSync(f)) missing.push(`${gp.id}: missing ${f}`);
  }
  if (gp.test && !existsSync(gp.test)) missing.push(`${gp.id}: missing test ${gp.test}`);
}

const domain = process.env.BLUE_VOICE_DOMAIN || spock.alchemyDomains?.voiceWorker || "";
if (!domain) {
  missing.push("alchemyDomains.voiceWorker or BLUE_VOICE_DOMAIN must be set");
}

if (missing.length > 0) {
  console.error(JSON.stringify({ ok: false, gate: "spock_contract", missing }, null, 2));
  process.exit(1);
}

// Gate 2: Bundle-verify the live Mac SMS daemon so missing imports/refs can never ship
const bundle = Bun.spawnSync(
  [process.execPath, "build", "--target=bun", "--outdir=/tmp/blue-verify-bundle", "native/blue-sms-bridge.ts"],
  { stdout: "pipe", stderr: "pipe" },
);
if (bundle.exitCode !== 0) {
  console.error(new TextDecoder().decode(bundle.stderr));
  console.error(JSON.stringify({ ok: false, gate: "daemon_bundle", exitCode: bundle.exitCode }));
  process.exit(bundle.exitCode ?? 1);
}

// Gate 3: Full test suite
const testRun = Bun.spawnSync([process.execPath, "test"], { stdout: "pipe", stderr: "pipe" });
const stdout = new TextDecoder().decode(testRun.stdout);
const stderr = new TextDecoder().decode(testRun.stderr);

if (testRun.exitCode !== 0) {
  console.error(stdout, stderr);
  console.error(JSON.stringify({ ok: false, gate: "bun_test", exitCode: testRun.exitCode }));
  process.exit(testRun.exitCode ?? 1);
}

const digest = createHash("sha256")
  .update(readFileSync("spock.json"))
  .update(stdout)
  .update(stderr)
  .digest("hex");

console.log(
  JSON.stringify(
    {
      ok: true,
      repo: spock.repo,
      goldenPathsVerified: spock.goldenPaths.length,
      gates: ["spock_contract", "daemon_bundle", "bun_test"],
      exitCode: 0,
      evidenceSha256: digest,
      ts: new Date().toISOString(),
    },
    null,
    2,
  ),
);
