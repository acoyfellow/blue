#!/usr/bin/env bash
# Allowlisted MMS/iMessage image receipt sender for Blue on macOS.
# Usage: blue-send-image.sh <recipient-handle> <image-path> [caption]
set -euo pipefail

TO="${1:-}"
IMG="${2:-}"
CAPTION="${3:-}"
ALLOWLIST="${BLUE_OWNERS:-+12152601407}"

if [[ -z "$TO" || -z "$IMG" ]]; then
  echo "Usage: $0 <recipient-handle> <image-path> [caption]" >&2
  exit 2
fi
if [[ ! -f "$IMG" ]]; then
  echo "Error: image file not found: $IMG" >&2
  exit 1
fi
if [[ ",$ALLOWLIST," != *",$TO,"* ]]; then
  echo "Error: recipient $TO is not in BLUE_OWNERS allowlist ($ALLOWLIST)" >&2
  exit 3
fi

ABS_IMG="$(cd "$(dirname "$IMG")" && pwd)/$(basename "$IMG")"

osascript - "$TO" "$ABS_IMG" "$CAPTION" <<'EOF'
on run argv
  set targetHandle to item 1 of argv
  set imgPath to POSIX file (item 2 of argv)
  set cap to item 3 of argv
  tell application "Messages"
    set targetService to 1st account whose service type = iMessage
    set targetBuddy to participant targetHandle of targetService
    if cap is not "" then
      send cap to targetBuddy
    end if
    send imgPath to targetBuddy
  end tell
end run
EOF
echo "{\"event\":\"mms_sent\",\"to\":\"$TO\",\"image\":\"$ABS_IMG\"}"
