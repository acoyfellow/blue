#!/usr/bin/env bash
# Zero-drop launchd wrapper for BlueAudioBridge.app.
# Reads the active session ID from ~/.config/blue/active-sms-session.txt so SMS & Voice stay in lockstep.
set -euo pipefail

SESSION_FILE="$HOME/.config/blue/active-sms-session.txt"
SESSION_ID="${BLUE_SESSION_ID:-}"
if [[ -z "$SESSION_ID" && -f "$SESSION_FILE" ]]; then
  SESSION_ID="$(tr -d ' \t\r\n' < "$SESSION_FILE")"
fi
if [[ -z "$SESSION_ID" ]]; then
  SESSION_ID="573c1e95-c516-4dae-979f-9bb508e71103"
fi

export BLUE_SESSION_ID="$SESSION_ID"
export BLUE_MYAX_HOST="${BLUE_MYAX_HOST:-my.ax.cloudflare.dev}"
export BLUE_TAP_DEVICE="${BLUE_TAP_DEVICE:-Blue Tap}"
export BLUE_OUT_DEVICE="${BLUE_OUT_DEVICE:-Blue Out}"
export BLUE_FILLERS_DIR="${BLUE_FILLERS_DIR:-$HOME/.config/blue/fillers}"

exec "$HOME/blue/native/BlueAudioBridge.app/Contents/MacOS/BlueAudioBridge"
