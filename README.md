# blue

> Zero-dependency, security-first iMessage & SMS bridge for macOS.

`blue` reads `~/Library/Messages/chat.db` (read-only via `bun:sqlite`, including `attributedBody` decoding) and sends blue-bubble iMessages or SMS via `argv`-safe AppleScript (`osascript`) — with a **default-deny recipient allowlist**, **OTP/2FA redaction**, **dry-run mode**, and **JSONL audit receipts**.

## Quickstart

You need a Mac with **Messages** signed into iMessage and **Bun**.

1. Grant **Full Disk Access** to your terminal in *System Settings → Privacy & Security → Full Disk Access*.
2. Check readiness:

```bash
bunx github:acoyfellow/blue doctor
```

3. Read & send:

```bash
blue chats
blue recent --limit 10
blue search "flight"
BLUE_ALLOW="+14155550100" blue send "+14155550100" "omw" --dry-run
```

## MCP server

Read-only by default; outbound `blue_send` only permits recipients listed in `BLUE_ALLOW`:

```json
{
  "mcpServers": {
    "blue": {
      "command": "bunx",
      "args": ["github:acoyfellow/blue", "mcp"],
      "env": {
        "BLUE_ALLOW": "+14155550100",
        "BLUE_AUDIT_LOG": "~/.config/blue/audit.jsonl"
      }
    }
  }
}
```

## Agent mode

Run `blue` as an agent on a Mac signed into its **own** Apple ID. You text it like any contact, so there is no self-echo.

```bash
BLUE_OWNERS="+15555550100" bun src/cli.ts agent --name air --dry-run
```

- **Fails closed:** it only answers `BLUE_OWNERS` (you) and `BLUE_PEERS` (sibling agents). Everyone else is ignored.
- **Group chats:** it replies only when mentioned (`@air`, or `@all`).
- **No runaway loops:** agent-to-agent replies stop after `--max-hops` (default 3) until a human speaks.
- **Always on:** `blue plist --name air` prints a launchd plist.

The default brain is an echo (`[air] heard: …`) to prove the loop. Pass your own `brain` to `startAgent()` from code.

## Security model

- `chat.db` is opened **read-only**.
- AppleScript gets recipient and text as **argv**, never interpolated into script source.
- **Default-deny** recipient allowlist on every send.
- 2FA / OTP codes are **redacted** before text leaves `blue`.
- Optional **JSONL audit** receipt for every send attempt.
