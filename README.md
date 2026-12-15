# blue

> **Stop building another AI app. Make your AI a Contact.**
>
> **No extra hardware. No Twilio. No SIM card. No monthly phone plan. No SIP disable.**

The whole trick is simply a **free dedicated second Apple ID** (e.g. `blue@yourdomain.com`) signed into `Messages.app` and `FaceTime.app` on any Mac you already own (or a separate macOS user account on your daily Mac so your personal iMessage stays untouched).

Because your AI is now a **native Apple Contact**, it inherits privileged OS surfaces that **no third-party AI app (ChatGPT, Claude, Perplexity)** can ever touch:

- **CarPlay:** *"Hey Siri, FaceTime Blue"* or *"Hey Siri, text Blue…"* hands-free while driving.
- **AirPods:** Siri announces Blue’s texts in your ears and lets you reply hands-free.
- **Apple Watch:** Blue lives natively on your wrist with zero Watch app.
- **iPhone Action Button:** One physical click → instant full-duplex voice call (`docs/ios-action-button.md`).
- **Real Group Chats:** Add Blue to any human iMessage group — 100% silent until `@blue`’d.
- **1-Tap Contact Card (`.vcf`):** `blue` texts you its own Apple Contact Card with avatar + handle (`scripts/generate-vcard.ts`).

---

## Architecture

```
iPhone / CarPlay / AirPods / Apple Watch (FaceTime + iMessage)
        │
        ├── FaceTime Audio & Screen-Share (zero Mac mic/speaker bleed)
        │       ├── Outbound audio ──► Blue Ear ──► Blue Tap (1-way lock-free FIFO HAL driver)
        │       │                                        │
        │       │                                        ▼
        │       │                              BlueAudioBridge.app (Swift)
        │       │                              • Zero-Chrome Direct WebSocket
        │       │                              • Semantic Turn-Taking (350ms / 700ms / 1600ms)
        │       │                              • Pre-cached thinking fillers + TTFA HUD
        │       │                              • Strict single-session PID exclusivity
        │       │                                        │
        │       ├── Inbound audio  ◄── Blue Mic ◄── Blue Out (1-way lock-free FIFO HAL driver)
        │       └── Screen-Share   ──► blue-facetime-vision.sh (live iPhone screen frame grabber)
        │
        └── iMessage / Rich Media (Messages.app + chat.db)
                ├── Inbound SMS  ──► blue-sms-bridge.ts
                │                    • Switchboard (/threads, /switch, /new, /status)
                │                    • Silent Group-Chat Concierge (@blue summarize [N])
                │                    • iOS Share Sheet URL -> instant TL;DR
                │                    • <1ms 6-emoji Tapback classifier + varied 10s slow-ack
                └── Outbound     ──► Text, Images, Videos, Audio, .vcf Cards (blue-send-media.sh)
                                     + Read receipts, "..." typing bubble, Cmd+R threaded replies (blue-ux)
```

---

## Key Features

- **Lock-Free 4-Device 1-Way Audio HAL Driver (`native/blue-audio/`):** Custom C11 atomic SPSC FIFO CoreAudio driver (`BlueAudio.driver`) exposing two completely isolated 1-way virtual cables (`Blue Out → Blue Mic` and `Blue Ear → Blue Tap`). Zero Mac mic/speaker bleed, zero voice mirroring.
- **Zero-Chrome Direct WebSocket Voice (`native/bridge/BlueAudioBridge.swift`):** Native Swift `.app` streaming 16 kHz mono Int16 PCM directly over WebSocket with Semantic Turn-Taking (`src/turn-taking.ts`), pre-cached thinking fillers, and per-turn `TTFA` telemetry.
- **FaceTime Screen-Share Co-Pilot (`native/blue-facetime-vision.sh`):** Tap *Share My Screen* on a FaceTime call from your iPhone → Blue captures live frames from the FaceTime window on Mac for real-time vision guidance (zero USB, zero jailbreak).
- **Silent Group-Chat Concierge (`src/group-concierge.ts`):** 100% silent in human group chats until `@blue` or `@all` is mentioned; supports `@blue summarize [N]` / `@blue catchup` with automatic OTP redaction and agent-to-agent hop caps.
- **Multi-Agent AI Phonebook & `.vcf` Contact Cards (`src/vcard.ts`, `src/phonebook.ts`):** Define specialist contacts (`Blue`, `Scout`, `Ops`), export 1-tap Apple Contact Cards with embedded avatars, and route group chats by `@mention`.
- **Native Messages UX (`native/blue-ux.swift`, `src/reaction-classifier.ts`, `src/slow-ack.ts`):** Read receipts, live `...` typing bubble, native `Cmd+R` inline threaded replies, `<1ms` 6-emoji Tapback classifier (`❤️ 👍 👎 😂 ‼️ ❓`), and varied non-repeating 10s+ status acks.
- **Rich Media (`native/blue-send-media.sh`):** Allowlisted iMessage sender for images, videos, playable audio clips, and `.vcf` Contact Cards (auto-staged into `~/Pictures/blue-outbox/` for macOS sandbox compatibility).
- **Spock Golden-Path Contract (`spock.json`):** Every golden path is locked and machine-verified via `bun run scripts/verify-golden-paths.ts`.

---

## Connect Any Agent Harness

`blue` has **zero vendor lock-in** — plug it into Claude Desktop, Cursor, Windsurf, Pi, OpenAI Agents, or your own custom harness:

### 1. Any MCP Client (stdio or Streamable HTTP)
```json
{
  "mcpServers": {
    "blue": {
      "command": "bun",
      "args": ["run", "/path/to/blue/src/cli.ts", "mcp"],
      "env": { "BLUE_OWNERS": "+15551234567" }
    }
  }
}
```
```bash
BLUE_OWNERS="+15551234567" BLUE_MCP_TOKEN="secret" bun run src/cli.ts mcp --http --port 8791
```

### 2. Any Voice Brain (WebSocket PCM-in / MP3-or-WAV-out)
```bash
BLUE_VOICE_WS_URL="wss://your-agent.example.com/voice" \
BLUE_VOICE_TOKEN="your-bearer-token" \
open native/BlueAudioBridge.app
```

### 3. Any CLI / Webhook SMS Brain
- **Stdin/stdout CLI hook:** `BLUE_BRAIN_CMD="python3 my_agent.py"`
- **HTTP webhook:** `BLUE_WEBHOOK_URL="https://your-agent.example.com/sms"`
- **Optional `my.ax` adapter:** `BLUE_MYAX_HOST="my.ax.cloudflare.dev"` (official `cloudflared access token`, zero Access bypass)

---

## Quickstart (60 Seconds)

```bash
./scripts/setup.sh
bun run scripts/verify-golden-paths.ts
bun run scripts/generate-vcard.ts --name Blue --handle your-agent@icloud.com
```

---

## Security & Privacy

- **Zero Twilio / Zero third-party telephony relay.**
- **Zero Cloudflare Access bypass** (official `cloudflared access token` CLI only).
- **Zero SIP disable / Zero private Apple frameworks.**
- **Default-deny `BLUE_OWNERS` allowlist** + **automatic OTP redaction** + **JSONL audit logs**.

---

## License

MIT
