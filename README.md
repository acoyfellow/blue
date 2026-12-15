# blue

![acoyfellow/blue architecture](assets/blue-hero.svg)

**Stop building another AI app. Make your AI a Contact.**

`acoyfellow/blue` turns **any** AI agent — Claude Code, Pi, Codex, OpenClaw, Cursor, or any custom MCP / WebSocket / Webhook brain — into a native **iMessage & FaceTime Audio Contact** on your iPhone, Apple Watch, Mac, and CarPlay.

- **Zero Twilio. Zero SIM cards. Zero Chrome tabs. Zero SIP disable.**
- **Zero extra hardware required:** Give your agent a dedicated free Apple ID signed into Messages & FaceTime on any Mac you already own.
- **100% harness-agnostic:** Plug in any MCP client, CLI command, HTTP webhook, or Realtime Voice WebSocket.

---

## Quick Start (60 Seconds)

```bash
git clone https://github.com/acoyfellow/blue.git && cd blue
bun run scripts/cli.ts setup
bun run doctor
bun run verify
```

Want to test Read receipts, Tapbacks, and `...` typing bubbles **with zero API keys**? Run:

```bash
bun run scripts/cli.ts demo
```

---

## Connect Any Harness (30 Seconds)

- **Claude Code:** `claude mcp add blue -- bun run /path/to/blue/src/index.ts`
- **Pi / Codex / Cursor / OpenClaw:** Add `bun run /path/to/blue/src/index.ts` as a stdio MCP server (see [`docs/harnesses.md`](docs/harnesses.md)).
- **Any CLI or HTTP Brain:** Set `BLUE_SMS_CMD="claude -p"` or `BLUE_SMS_WEBHOOK_URL="http://localhost:8787/sms"`.
- **Any Realtime Voice Brain:** Set `BLUE_VOICE_WS_URL="wss://your-voice-server.example.com/ws"` (OpenAI Realtime, Gemini Live, Cloudflare Workers AI, or local Whisper + Kokoro).
- **Optional Fast Edge Triage:** Set `BLUE_TRIAGE_URL` (falls back to `<1ms` local complexity/urgency classifier).

---

## What Blue Does (26 Verified Golden Paths)

| Layer | Capabilities (`spock.json`) |
| --- | --- |
| **Voice & Ambient** | 4-device lock-free 1-way `BlueAudio.driver` HAL (zero echo), native Swift `BlueAudioBridge.app`, Semantic Turn-Taking, Voice Pro fillers, **Ambient Wake-Latch** (`Quiet Ambient → "Blue, ..." 45s sticky latch`), **Multi-Agent Voice Join/Leave**, and **Proactive Whisper**. |
| **Native iMessage UX** | Auto Read receipts, 0 ms `...` typing heartbeat, native `Cmd+R` inline threaded replies, native `Cmd+T` Tapbacks (with burst cooldown), **System-1 Complexity & Urgency Triage**, **Self-Cleaning Ack Tracker**, and **Self-Healing `imagent` Watchdog**. |
| **Interactive SMS Control** | **Inbound Tapback Control Plane** (`👍`/`👎`/`❓`/`‼️`), **Inbound Voice Notes / Screenshots / Files** (`chat.db` attachments), **Zero-Extra-Apple-ID Multi-Agent Conference** (`/join`, `/drop`, `/roster`, `@agent`), **Switchboard** (`/threads`, `/switch`, `/new`, `/status`), Silent Group-Chat Concierge (`@blue summarize` + OTP redaction), and URL Share TL;DR. |
| **Rich Media, Cards & Safety** | Sandboxed `~/Pictures/blue-outbox/` media delivery (Image, Video, Audio), **Retina Dark-Mode Terminal & PR Cards**, **Native Apple Rich Link Cards**, **`.vcf` Contact Cards**, **`.ics` Calendar Invites**, **Bubble/Screen Effects**, **On-Demand `.m4a` Voice Notes**, **1-Tap Apple Maps Cards**, **Fail-Closed `blue doctor`**, and **Strict E.164 Caller Authority**. |

## License

MIT
