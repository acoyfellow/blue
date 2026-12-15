#!/usr/bin/env bash
# FaceTime Screen-Share Co-Pilot Frame Grabber (macOS)
# Finds the active FaceTime.app video/screen-share window via CoreGraphics (CGWindowListCopyWindowInfo)
# and captures a crisp JPEG frame for live vision analysis — zero USB, zero jailbreak, zero SIP disable.
# Usage: blue-facetime-vision.sh [output-jpg-path]
set -euo pipefail

OUT="${1:-/tmp/blue-facetime-frame.jpg}"

WIN_ID=$(swift - <<'EOF'
import CoreGraphics
import Foundation
let opts: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
guard let list = CGWindowListCopyWindowInfo(opts, kCGNullWindowID) as? [[String: Any]] else { exit(0) }
var bestId: Int = 0
var bestArea: Double = 0
for w in list {
  guard let owner = w[kCGWindowOwnerName as String] as? String, owner == "FaceTime" else { continue }
  guard let layer = w[kCGWindowLayer as String] as? Int, layer == 0 else { continue }
  guard let b = w[kCGWindowBounds as String] as? [String: Any],
        let width = b["Width"] as? Double, let height = b["Height"] as? Double,
        let wid = w[kCGWindowNumber as String] as? Int else { continue }
  let area = width * height
  if area > bestArea && width >= 200 && height >= 200 {
    bestArea = area
    bestId = wid
  }
}
if bestId > 0 { print(bestId) }
EOF
)

if [[ -z "$WIN_ID" ]]; then
  echo '{"event":"no_facetime_window"}'
  exit 1
fi

TMP_PNG="${OUT%.jpg}.png"
screencapture -x -o -l "$WIN_ID" "$TMP_PNG"
sips -s format jpeg -s formatOptions 80 "$TMP_PNG" --out "$OUT" >/dev/null
rm -f "$TMP_PNG"
BYTES=$(stat -f%z "$OUT" 2>/dev/null || wc -c < "$OUT")
echo "{\"event\":\"facetime_frame_captured\",\"windowId\":$WIN_ID,\"path\":\"$OUT\",\"bytes\":$BYTES}"
