# Connecting Any AI Harness to Blue

`acoyfellow/blue` is 100% harness-agnostic. Pick your favorite agent below:

## Claude Code
```bash
claude mcp add blue -- bun run /path/to/blue/src/index.ts
```
Or pipe inbound iMessages directly into Claude Code:
```bash
BLUE_SMS_CMD="claude -p" bun run native/blue-sms-bridge.ts
```

## Pi / ChatGPT (Codex) / Any MCP Client
Add Blue as a standard stdio MCP server:
```json
{
  "mcpServers": {
    "blue": {
      "command": "bun",
      "args": ["run", "/path/to/blue/src/index.ts"]
    }
  }
}
```

## OpenClaw / Custom HTTP Webhook
Point Blue at any 10-line HTTP server (`POST { from, text, rowid }` → `{ reply }`):
```bash
BLUE_SMS_WEBHOOK_URL="http://localhost:8787/sms" bun run native/blue-sms-bridge.ts
```

## Realtime Voice (OpenAI Realtime, Gemini Live, Cloudflare Workers AI, Local Whisper+Kokoro)
Point `BlueAudioBridge.app` at any WebSocket audio endpoint:
```bash
BLUE_VOICE_WS_URL="wss://your-voice-server.example.com/ws"
```
