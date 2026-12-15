# blue

> **Your own auditable personal agent phone line — FaceTime Audio + iMessage + MMS/Audio/Video — wired straight to your AI agent with zero Twilio, zero Chrome tabs, and zero SIP disable.**

**No extra hardware required. No Twilio. No SIM card. No monthly phone plan.**

The whole trick is simply a **free dedicated second Apple ID** (e.g. `agent@yourdomain.com`) signed into `Messages.app` and `FaceTime.app` — running on any Mac you already own (or in a separate macOS user account on your daily Mac so your personal iMessage stays untouched). Call it via FaceTime Audio from your iPhone, text it blue bubbles (including images, audio clips, and videos), switch between live agent threads by SMS, and audit every single call and message locally.

---

## Architecture

```
iPhone (FaceTime Audio + iMessage)
        │
        ├── FaceTime Audio (zero Air mic, zero Air speakers)
        │       ├── Outbound audio ──► Blue Ear ──► Blue Tap (1-way lock-free FIFO HAL driver)
        │       │                                        │
        │       │                                        ▼
        │       │                              BlueAudioBridge.app (Swift)
        │       │                              • Direct WebSocket (Zero Chrome)
        │       │                              • `cloudflared access token` auth
        │       │                              • Pre-cached <250ms thinking fillers
        │       │                              • Strict single-session PID exclusivity
        │       │                                        │
        │       └── Inbound audio  ◄── Blue Mic ◄── Blue Out (1-way lock-free FIFO HAL driver)
        │
        └── iMessage / MMS (Messages.app + chat.db)
                ├── Inbound SMS  ──► blue-sms-bridge.ts (Blue Switchboard: /threads, /switch, /new)
                │                         └──► POST /api/sessions/<id>/inject
                └── Outbound     ──► Text replies, images, audio clips, videos (blue-send-media.sh)
                                     + Tapbacks & "..." typing bubble (blue-ux.swift)
```

---

## Key Features

- **Lock-Free 4-Device 1-Way Audio HAL Driver (`native/blue-audio/`):** Custom C11 atomic SPSC FIFO CoreAudio driver (`BlueAudio.driver`) exposing two completely isolated 1-way virtual cables (`Blue Out → Blue Mic` and `Blue Ear → Blue Tap`). Zero MacBook mic/speaker bleed, zero echo cancellation distortion, zero voice mirroring.
- **Zero-Chrome Direct WebSocket Voice (`native/bridge/BlueAudioBridge.swift`):** Native Swift macOS `.app` that streams 16 kHz mono Int16 PCM directly over WebSocket to your agent (`wss://<host>/agents/voice-think-agent/<sessionId>`), authenticated via official `cloudflared access token` (zero Cloudflare Access bypass, zero browser tabs).
- **Blue Voice Pro Fillers:** Pre-cached natural filler clips (`~/.config/blue/fillers/`) play softly if agent thinking exceeds 650 ms and cancel the millisecond real TTS audio arrives.
- **Live Two-Way SMS Switchboard (`native/blue-sms-bridge.ts`):** Polls `~/Library/Messages/chat.db` and injects owner replies straight into your active thread. Text `/threads`, `/switch <num|name|id>`, `/new`, or `/status` to jump between threads — SMS and Voice hand off in lockstep.
- **Rich Media Receipts (`native/blue-send-media.sh`):** Send allowlisted images (`.png`/`.jpg`/`.heic`), playable audio clips (`.m4a`/`.mp3`), and videos (`.mp4`/`.mov`) straight to your iPhone over iMessage.
- **Native Messages UX (`native/blue-ux.swift`):** Trigger iMessage Tapback reactions (`love`, `like`, `laugh`, etc.) and live `...` typing indicators via macOS Accessibility — zero private APIs, zero SIP disable.
- **Streamable HTTP MCP Server + MCP Apps (`src/`):** 15 MCP tools + 4 `ui://blue/*` interactive MCP Apps with Bearer auth, OTP redaction, default-deny allowlists, and JSONL audit logs.

---

## Security & Privacy

- **Zero Twilio / Zero third-party telephony relay:** Audio and messages travel exclusively over Apple FaceTime/iMessage and your own authenticated endpoint.
- **Zero Cloudflare Access bypass:** Uses official `cloudflared access token` CLI auth on the host Mac.
- **Default-deny allowlist:** Outbound calls, SMS, and media attachments refuse any recipient not explicitly listed in `BLUE_OWNERS`.
- **OTP redaction by default:** 4–8 digit verification codes are automatically redacted from message reads.
- **Zero SIP disable / Zero private frameworks:** Uses standard CoreAudio HAL plug-in APIs, Accessibility (`AXUIElement`), and AppleScript.

---

## Quickstart

```bash
# 1. Install dependencies & run test suite
bun install
bun test

# 2. Build & install the 4-device 1-way HAL audio driver (macOS)
make -C native audio
sudo /usr/local/bin/blue-install-driver

# 3. Compile native Swift helpers
swiftc -O native/bridge/BlueAudioBridge.swift -o native/BlueAudioBridge.app/Contents/MacOS/BlueAudioBridge
swiftc -O native/voice-ax.swift -o native/blue-voice-ax
swiftc -O native/blue-ux.swift -o native/blue-ux

# 4. Run the MCP server (stdio or Streamable HTTP)
bun run src/cli.ts mcp --http --port 8791
```

---

## Connect Any Agent Harness

`blue` has **zero vendor lock-in** — it is a standalone MCP server + native macOS audio/iMessage bridge that plugs into any agent harness:

### 1. Any MCP Client (Claude Desktop, Cursor, Windsurf, Pi, custom agents)
```json
{
  "mcpServers": {
    "blue": {
      "command": "bun",
      "args": ["run", "/path/to/blue/src/cli.ts", "mcp"],
      "env": {
        "BLUE_OWNERS": "+15551234567"
      }
    }
  }
}
```
Or run over Streamable HTTP MCP with Bearer auth:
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
- **Optional `my.ax` adapter:** `BLUE_MYAX_HOST="my.ax.cloudflare.dev"` (uses `cloudflared access token`)

### 4. Native Messages UX (`blue-ux`)
```bash
./native/blue-ux typing on          # show live "..." typing bubble
./native/blue-ux typing off         # clear typing bubble
./native/blue-ux reply "On it!"     # native inline threaded reply (Cmd+R)
./native/blue-ux react like         # native Tapback reaction (Cmd+T + 1..6)
```

---

## License

MIT
