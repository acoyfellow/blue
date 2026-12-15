import { describe, expect, test } from "bun:test";
import { evaluateImagentHealth } from "../src/watchdog";

describe("blue self-healing imagent watchdog", () => {
  test("reports healthy when all recent outbound messages are sent or fresh", () => {
    const res = evaluateImagentHealth([
      { rowid: 100, isSent: 1, ageMs: 30_000 },
      { rowid: 101, isSent: 0, ageMs: 4_000 },
    ]);
    expect(res.shouldRecover).toBe(false);
    expect(res.reason).toBe("healthy");
  });

  test("triggers recovery when an outbound message stays is_sent=0 past threshold", () => {
    const res = evaluateImagentHealth(
      [{ rowid: 85, isSent: 0, ageMs: 18_000 }],
      { stallThresholdMs: 15_000, now: 100_000, lastRecoveryAt: 0 },
    );
    expect(res.shouldRecover).toBe(true);
    expect(res.stuckRowIds).toEqual([85]);
  });

  test("enforces cooldown to prevent recovery loops", () => {
    const res = evaluateImagentHealth(
      [{ rowid: 85, isSent: 0, ageMs: 20_000 }],
      { stallThresholdMs: 15_000, cooldownMs: 60_000, now: 100_000, lastRecoveryAt: 80_000 },
    );
    expect(res.shouldRecover).toBe(false);
    expect(res.reason).toBe("cooldown_active");
  });
});
