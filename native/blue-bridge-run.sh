#!/bin/bash
set -eu
export BLUE_BRIDGE_WATCHDOG=1 BLUE_VOICE_FILLERS=0
exec "$HOME/.config/blue/voice-stage.frCBeD/native/launch.sh"
