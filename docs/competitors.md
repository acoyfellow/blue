# Competitor & Ecosystem Catalog

Ongoing intelligence catalog for **`acoyfellow/blue`** (and **`acoyfellow/hand`**). Machine-readable source of truth: [`data/competitors.json`](../data/competitors.json).

| Repo | Category | Stack | Best Ideas to Monitor / Mine | Where `blue` Leads |
| --- | --- | --- | --- | --- |
| [`kingbootoshi/facetime-bridge`](https://github.com/kingbootoshi/facetime-bridge) | FaceTime Voice | Swift + Bun + BlackHole + Chromium | Fail-closed `doctor` (GP-24), strict E.164 AX card auth (GP-25), AX fixtures + opt-in recording (GP-26) | Zero Chrome (`BlueAudioBridge.app`), custom 4-device 1-way HAL, full iMessage + Ambient |
| [`DATA-158/data-facetime-voice`](https://github.com/DATA-158/data-facetime-voice) | FaceTime Voice | FaceTime + local Whisper + streaming TTS + `launchd` | Warm LLM worker pre-warming for ultra-low TTFA | Direct Cloudflare Workers AI WS + 1-way HAL + dual-channel iMessage cards |
| [`kakarot0105/mac-picks-up`](https://github.com/kakarot0105/mac-picks-up) | FaceTime Voice | FaceTime + Claude Code + Gemini Live / Whisper+Gemma+Kokoro | 100% offline/free on-Mac voice fallback (`Whisper + Kokoro`) | Harness-agnostic, Ambient wake-latch, multi-agent conference |
| [`thenavidm/imessage-mcp-cli`](https://github.com/thenavidm/imessage-mcp-cli) | iMessage MCP | macOS `chat.db` MCP + CLI | Full-history search, contact lookup, voice-note transcription | Full native Messages UX (Read, typing, Tapbacks, `Cmd+R`, Retina cards, FaceTime) |
| [`adelaidasofia/imessage-mcp`](https://github.com/adelaidasofia/imessage-mcp) | iMessage MCP | macOS `chat.db` MCP | FTS5 full-text search over `chat.db`, draft+confirm send gate | Live 2-way daemon + System-1 triage + Tapback control plane |
| [`tarun101/imessage-mcp`](https://github.com/tarun101/imessage-mcp) | iMessage MCP | Local-first Messages MCP | Explicit recipient allowlist + append-only outbound audit log | Owner-locked bridge + self-healing `imagent` watchdog + 26 Spock golden paths |
| [`tszaks/imessage-mcp`](https://github.com/tszaks/imessage-mcp) | iMessage MCP | macOS `chat.db` MCP | Photo attachments + confirmation gates | Verified sandboxed delivery across Image, Video, Audio, `.vcf`, `.ics` |
| [`JosssphZhou/poki`](https://github.com/JosssphZhou/poki) | iOS Agent | iPhone screen agent + BlueBubbles/Photon | Unified iMessage + real iPhone UI control | Clean separation: `acoyfellow/blue` (zero BlueBubbles) + `acoyfellow/hand` (USB iOS AX) |

## Top Next Ideas Mined (Not Yet Built)
1. **Local-Only Offline Voice Fallback (`Whisper + Kokoro`)** for zero-cloud / no-Wi-Fi calls (`mac-picks-up`).
2. **FTS5 Full-History `chat.db` Search + Contact Resolution** (`adelaidasofia/imessage-mcp`, `thenavidm/imessage-mcp-cli`).
3. **Append-Only Outbound Audit Log (`~/.config/blue/audit.jsonl`) + Recipient Allowlist** (`tarun101/imessage-mcp`).
4. **Warm-Worker Pre-Warming** before call pickup (`DATA-158/data-facetime-voice`).
