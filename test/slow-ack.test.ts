import { describe, expect, test } from "bun:test";
import { SLOW_ACK_MESSAGES, pickSlowAck } from "../src/slow-ack";

describe("blue varied slow-turn acks", () => {
  test("returns a valid message from the pool", () => {
    const pick = pickSlowAck(undefined, () => 0.25);
    expect(SLOW_ACK_MESSAGES.includes(pick.text as any)).toBe(true);
  });

  test("never repeats the exact same message twice in a row", () => {
    const first = pickSlowAck(undefined, () => 0.0);
    const second = pickSlowAck(first.index, () => 0.0);
    expect(second.index).not.toBe(first.index);
    expect(second.text).not.toBe(first.text);
  });
});
