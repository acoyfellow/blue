# blue

![acoyfellow/blue architecture](assets/blue-hero.svg)

**Stop building another AI app. Make your AI a Contact.**

`acoyfellow/blue` turns any AI agent (Claude, Pi, Codex, OpenClaw, MCP, or custom WebSocket brain) into a native **iMessage & FaceTime Audio Contact** on your iPhone, Apple Watch, Mac, and CarPlay.

- **Zero Twilio. Zero SIM cards. Zero Chrome tabs. Zero SIP disable.**
- **Zero extra hardware required:** Give your agent a dedicated free Apple ID signed into Messages & FaceTime on any Mac you already own.
- **Harness-agnostic:** Works with any MCP client, any WebSocket voice brain, or any CLI/webhook SMS brain.

---

## Quick Start (60 Seconds)

```bash
git clone https://github.com/acoyfellow/blue.git && cd blue
./scripts/setup.sh
```

Then verify all **26 Spock Golden Paths** (`spock.json`):

```bash
bun run verify
bun run doctor
```

---

## What Blue Does (26 Verified Golden Paths)

| Layer | Capabilities (`spock.json`) |
| --- | --- |
| **Voice & Ambient** | 4-device lock-free 1-way `BlueAudio.driver` HAL (zero echo), direct WebSocket `BlueAudioBridge.app`, Semantic Turn-Taking, Voice Pro fillers, **Ambient Wake-Latch** (`Quiet Ambient → "Blue, ..." 45s sticky latch`), **Multi-Agent Voice Join/Leave**, and **Proactive Whisper** (`scripts/blue-whisper.ts`). |
| **Native iMessage UX** | Auto Read receipts, live `...` typing bubble, native `Cmd+R` inline threaded replies, native `Cmd+T` Tapbacks, **System-1 Complexity Triage** (`2.5s..15s` dynamic inline acks + optional `@cf/cloudflare/clef-2` hook), **Self-Cleaning Ack Tracker**, and **Self-Healing `imagent` Watchdog**. |
| **Interactive SMS Control** | **Inbound Tapback Control Plane** (`👍`/`👎`/`❓`/`‼️` on Blue's bubbles), **Inbound Voice Notes / Screenshots / Files** (`chat.db` attachments), **Zero-Extra-Apple-ID Multi-Agent Conference** (`/join`, `/drop`, `/roster`, `@agent`), **Switchboard** (`/threads`, `/switch`, `/new`, `/status`), Silent Group-Chat Concierge (`@blue summarize` + OTP redaction), and URL Share TL;DR. |
| **Rich Media & Cards** | Sandboxed `~/Pictures/blue-outbox/` media delivery (Image, Video, Audio), **Retina Dark-Mode Terminal & PR Review Cards** (`scripts/render-card.ts`), **Event → Card → Tapback Loop**, **Native Apple Rich Link Cards** (OpenGraph), **Apple Contact Card `.vcf`** (`scripts/generate-vcard.ts`), **`.ics` 1-Tap Calendar Invites** (`scripts/generate-ics.ts`), AI Phonebook, Native Bubble/Screen Effects, On-Demand `.m4a` Voice Notes, 1-Tap Apple Maps/CarPlay Cards, and FaceTime Screen-Share vision. |

---

## Bring Your Own Brain

- **Voice WebSocket:** Set `BLUE_VOICE_WS_URL` (defaults to your Cloudflare Worker / Alchemy domain, e.g. `blue-voice.customer0.dev`).
- **System-1 Edge Triage (optional):** Set `BLUE_TRIAGE_URL` (e.g. a Workers AI `@cf/cloudflare/clef-2` route; falls back to `<1ms` local scorer).
- **MCP / CLI:** Run `bun run src/index.ts` or connect any MCP client directly.
- **iOS Action Button:** See [`docs/ios-action-button.md`](docs/ios-action-button.md) for 1-tap FaceTime Audio & Dictate Shortcuts.

## License

MIT
