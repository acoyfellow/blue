# Blue Protocol (`blue/v1`)

A minimal, harness-agnostic JSON wire contract for connecting any AI agent (Claude Code, Pi, ChatGPT / Codex, OpenClaw, or custom Workers) to native iMessage & FaceTime Audio.

## Envelopes

- `inbound_message`: `{ version: "blue/v1", kind: "inbound_message", from, text, rowid, attachments? }`
- `inbound_tapback`: `{ version: "blue/v1", kind: "inbound_tapback", from, reaction, targetGuid }`
- `outbound_reply`: `{ version: "blue/v1", kind: "outbound_reply", to, text, effect?, replyToGuid? }`
- `proactive_whisper`: `{ version: "blue/v1", kind: "proactive_whisper", text, chime? }`
