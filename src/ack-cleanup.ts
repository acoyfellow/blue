// GP-20: Self-Cleaning Triage Ack Tracker.
// Ensures fast System-1 triage acks never fire after a real answer has already landed
// and tracks whether an ack bubble was sent so replies can stay clean and deduplicated.

export interface AckState {
  inboundRowId: number;
  ackSent: boolean;
  ackRowId?: number;
  cancelled: boolean;
  scheduledAt: number;
}

export class TriageAckTracker {
  private entries = new Map<number, AckState>();

  schedule(inboundRowId: number, now = Date.now()): AckState {
    const st: AckState = {
      inboundRowId,
      ackSent: false,
      cancelled: false,
      scheduledAt: now,
    };
    this.entries.set(inboundRowId, st);
    return st;
  }

  markReplied(inboundRowId: number): { suppressedAck: boolean; needsCleanup: boolean } {
    const st = this.entries.get(inboundRowId);
    if (!st) return { suppressedAck: false, needsCleanup: false };
    if (!st.ackSent) {
      st.cancelled = true;
      return { suppressedAck: true, needsCleanup: false };
    }
    return { suppressedAck: false, needsCleanup: true };
  }

  canSendAck(inboundRowId: number): boolean {
    const st = this.entries.get(inboundRowId);
    return Boolean(st && !st.cancelled && !st.ackSent);
  }

  markAckSent(inboundRowId: number, ackRowId?: number): void {
    const st = this.entries.get(inboundRowId);
    if (st) {
      st.ackSent = true;
      st.ackRowId = ackRowId;
    }
  }
}
