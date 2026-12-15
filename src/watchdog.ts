// Self-healing imagent Watchdog:
// Detects when an outbound iMessage stays stuck at is_sent=0 beyond the stall threshold
// (e.g. after a sandboxed attachment failure) and triggers a bounded imagent recovery
// with cooldown protection so it never crash-loops.

export interface OutboundRow {
  rowid: number;
  isSent: number;
  ageMs: number;
}

export interface WatchdogDecision {
  shouldRecover: boolean;
  stuckRowIds: number[];
  reason: string;
}

export function evaluateImagentHealth(
  rows: OutboundRow[],
  opts?: { stallThresholdMs?: number; cooldownMs?: number; lastRecoveryAt?: number; now?: number },
): WatchdogDecision {
  const stallMs = opts?.stallThresholdMs ?? 15_000;
  const cooldownMs = opts?.cooldownMs ?? 60_000;
  const now = opts?.now ?? Date.now();
  const last = opts?.lastRecoveryAt ?? 0;

  const stuck = rows.filter((r) => r.isSent === 0 && r.ageMs >= stallMs).map((r) => r.rowid);
  if (stuck.length === 0) {
    return { shouldRecover: false, stuckRowIds: [], reason: "healthy" };
  }
  if (last > 0 && now - last < cooldownMs) {
    return { shouldRecover: false, stuckRowIds: stuck, reason: "cooldown_active" };
  }
  return { shouldRecover: true, stuckRowIds: stuck, reason: "stalled_outbound_detected" };
}
