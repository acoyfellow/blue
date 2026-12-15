#!/usr/bin/env bash
# 1-command guided setup for acoyfellow/blue on macOS.
# No extra hardware, no Twilio, no SIM card — just a free dedicated Apple ID on any Mac.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "==> [1/4] Installing JS dependencies & running test suite..."
bun install --frozen-lockfile 2>/dev/null || bun install
bun test

if [[ "$(uname -s)" == "Darwin" ]]; then
  echo "==> [2/4] Compiling native Swift helpers..."
  mkdir -p native/BlueAudioBridge.app/Contents/MacOS
  swiftc -O native/bridge/BlueAudioBridge.swift -o native/BlueAudioBridge.app/Contents/MacOS/BlueAudioBridge
  swiftc -O native/voice-ax.swift -o native/blue-voice-ax
  swiftc -O native/blue-ux.swift -o native/blue-ux
  chmod +x native/blue-send-media.sh native/blue-bridge-run.sh native/blue-facetime-vision.sh

  echo "==> [3/4] Checking 4-device 1-way HAL audio driver..."
  if [[ -d "/Library/Audio/Plug-Ins/HAL/BlueAudio.driver" ]]; then
    echo "    BlueAudio.driver already installed."
  else
    echo "    Run: make -C native audio && sudo /usr/local/bin/blue-install-driver"
  fi
fi

echo "==> [4/4] Setup complete!"
echo "    Start MCP server: bun run src/cli.ts mcp --http --port 8791"
echo "    Generate Contact Card: bun run scripts/generate-vcard.ts --name Blue --handle your-agent@icloud.com"
