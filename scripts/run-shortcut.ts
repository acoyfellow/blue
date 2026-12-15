#!/usr/bin/env bun
// GP-27 CLI: bun run scripts/run-shortcut.ts --list | --name "Lights Off" [--input "text"]
import { buildShortcutArgs } from "../src/shortcuts-bridge";

const args = process.argv.slice(2);
if (args.includes("--list")) {
  const p = Bun.spawnSync(["/usr/bin/shortcuts", "list"], { stdout: "pipe", stderr: "pipe" });
  console.log(new TextDecoder().decode(p.stdout).trim());
  process.exit(p.exitCode ?? 0);
}

const nameIdx = args.indexOf("--name");
const name = nameIdx !== -1 ? args[nameIdx + 1] : "";
if (!name) {
  console.error("Usage: bun run scripts/run-shortcut.ts --list | --name <Shortcut Name>");
  process.exit(1);
}

const cmdArgs = buildShortcutArgs({ name });
const p = Bun.spawnSync(["/usr/bin/shortcuts", ...cmdArgs], { stdout: "pipe", stderr: "pipe" });
console.log(JSON.stringify({ event: "shortcut_ran", name, exitCode: p.exitCode, stdout: new TextDecoder().decode(p.stdout).trim() }));
process.exit(p.exitCode ?? 0);
