#!/usr/bin/env bash
# Allowlisted iMessage media attachment sender (images, audio clips, videos) for Blue on macOS.
# Usage: blue-send-media.sh <recipient-handle> <file-path> [caption]
set -euo pipefail

TO="${1:-}"
MEDIA="${2:-}"
CAPTION="${3:-}"
ALLOWLIST="${BLUE_OWNERS:-+12152601407}"

if [[ -z "$TO" || -z "$MEDIA" ]]; then
  echo "Usage: $0 <recipient-handle> <file-path> [caption]" >&2
  exit 2
fi
if [[ ! -f "$MEDIA" ]]; then
  echo "Error: media file not found: $MEDIA" >&2
  exit 1
fi
if [[ ",$ALLOWLIST," != *",$TO,"* ]]; then
  echo "Error: recipient $TO is not in BLUE_OWNERS allowlist ($ALLOWLIST)" >&2
  exit 3
fi

ABS_MEDIA="$(cd "$(dirname "$MEDIA")" && pwd)/$(basename "$MEDIA")"
EXT="${ABS_MEDIA##*.}"
EXT_LOWER="$(printf '%s' "$EXT" | tr '[:upper:]' '[:lower:]')"
case "$EXT_LOWER" in
  png|jpg|jpeg|gif|webp|heic) KIND="image" ;;
  m4a|mp3|wav|aiff|caf)       KIND="audio" ;;
  mp4|mov|m4v)                KIND="video" ;;
  *)                          KIND="file"  ;;
esac

osascript - "$TO" "$ABS_MEDIA" "$CAPTION" <<'EOF'
on run argv
  set targetHandle to item 1 of argv
  set mediaPath to POSIX file (item 2 of argv)
  set cap to item 3 of argv
  tell application "Messages"
    set targetService to 1st account whose service type = iMessage
    set targetBuddy to participant targetHandle of targetService
    if cap is not "" then
      send cap to targetBuddy
    end if
    send mediaPath to targetBuddy
  end tell
end run
EOF
echo "{\"event\":\"media_sent\",\"kind\":\"$KIND\",\"to\":\"$TO\",\"path\":\"$ABS_MEDIA\"}"
