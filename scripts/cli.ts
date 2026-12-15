#!/usr/bin/env bun
// Unified `blue` CLI: blue setup | doctor | verify | mcp | demo | send <to> <text>
const [sub = "help", ...rest] = process.argv.slice(2);

const routes: Record<string, string[]> = {
  setup: ["bash", "scripts/setup.sh"],
  doctor: [process.execPath, "run", "scripts/doctor.ts"],
  verify: [process.execPath, "run", "scripts/verify-golden-paths.ts"],
  mcp: [process.execPath, "run", "src/index.ts"],
};

if (sub in routes) {
  const p = Bun.spawnSync(routes[sub], { stdio: ["inherit", "inherit", "inherit"] });
  process.exit(p.exitCode ?? 0);
}

if (sub === "demo") {
  console.log("Blue zero-API-key demo mode:");
  console.log("  1. Run `bun run doctor` to verify macOS Messages & BlueAudio.driver.");
  console.log("  2. Text your Mac's Apple ID from your iPhone — Blue marks Read, Tapbacks, shows `...`, and echoes back.");
  console.log("  3. Ready for a real brain? Set BLUE_SMS_CMD=\"claude -p\" or BLUE_SMS_WEBHOOK_URL=http://localhost:8787/sms");
  process.exit(0);
}

if (sub === "send" && rest.length >= 2) {
  const [to, ...words] = rest;
  const body = words.join(" ");
  const script = `on run argv\n  tell application "Messages"\n    set s to 1st account whose service type = iMessage\n    send (item 2 of argv) to participant (item 1 of argv) of s\n  end tell\nend run`;
  const p = Bun.spawnSync(["osascript", "-e", script, to, body], { stdio: ["inherit", "inherit", "inherit"] });
  process.exit(p.exitCode ?? 0);
}

console.log(`Usage: blue <command>
  setup             Install & configure Blue on macOS
  doctor            Fail-closed pre-flight diagnostics (JSON)
  verify            Verify all 26 Spock golden paths + tests
  mcp               Start the stdio MCP server
  demo              Zero-API-key 60-second local demo instructions
  send <to> <text>  Send an iMessage directly`);
