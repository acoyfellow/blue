#!/usr/bin/env bash
# Post-deploy healthcheck for air: restarts blue-sms-bridge.ts and asserts clean startup with zero sms_poll_error lines.
set -euo pipefail

pkill -f blue-sms-bridge.ts 2>/dev/null || true
sleep 0.3
: > /tmp/blue-sms-bridge.log
nohup "${HOME}/.bun/bin/bun" "${HOME}/blue/native/blue-sms-bridge.ts" >> /tmp/blue-sms-bridge.log 2>&1 &
sleep 1.5

if ! grep -q '"event":"sms_bridge_started"' /tmp/blue-sms-bridge.log; then
  echo '{"ok":false,"error":"sms_bridge_started not found"}' >&2
  cat /tmp/blue-sms-bridge.log >&2
  exit 1
fi

if grep -q '"event":"sms_poll_error"' /tmp/blue-sms-bridge.log; then
  echo '{"ok":false,"error":"sms_poll_error detected after restart"}' >&2
  cat /tmp/blue-sms-bridge.log >&2
  exit 1
fi

echo '{"ok":true,"healthcheck":"air_sms_bridge_clean"}'
