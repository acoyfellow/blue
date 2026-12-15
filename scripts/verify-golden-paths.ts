#!/usr/bin/env bun
// Spock Golden-Path Contract Verifier for acoyfellow/blue
import { existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const contractRaw = readFileSync(join(root, "spock.json"), "utf8");
const contract = JSON.parse(contractRaw) as {
  repo: string;
  goldenPaths: Array<{ id: string; name: string; files: string[]; test?: string }>;
};

const missing: string[] = [];
for (const gp of contract.goldenPaths) {
  for (const f of gp.files) {
    if (!existsSync(join(root, f))) missing.push(`${gp.id}: missing ${f}`);
  }
  if (gp.test && !existsSync(join(root, gp.test))) {
    missing.push(`${gp.id}: missing test ${gp.test}`);
  }
}

if (missing.length > 0) {
  console.error(JSON.stringify({ ok: false, missing }, null, 2));
  process.exit(1);
}

const proc = Bun.spawnSync(["bun", "test"], { cwd: root });
const stdout = proc.stdout.toString();
const stderr = proc.stderr.toString();
if (proc.exitCode !== 0) {
  console.error(stdout + stderr);
  process.exit(proc.exitCode);
}

const digest = createHash("sha256").update(contractRaw + "\n" + stderr).digest("hex");
console.log(
  JSON.stringify(
    {
      ok: true,
      repo: contract.repo,
      goldenPathsVerified: contract.goldenPaths.length,
      exitCode: proc.exitCode,
      evidenceSha256: digest,
      ts: new Date().toISOString(),
    },
    null,
    2,
  ),
);
