import { describe, expect, test } from "bun:test";
import { createAmbientState, stepAmbient } from "../src/ambient";

describe("Ambient Blue wake-latch & multi-agent voice conference", () => {
  test("ignores unaddressed room chatter in Quiet Ambient standby", () => {
    const s0 = createAmbientState(45_000);
    const r = stepAmbient(s0, "pass me the coffee please", 1000);
    expect(r.action).toBe("ignore");
    expect(r.next.mode).toBe("standby");
  });

  test("latches into active mode on wake-word and relaxes after 45s", () => {
    const s0 = createAmbientState(45_000);
    const r1 = stepAmbient(s0, "Blue, what is on my review queue?", 1000);
    expect(r1.action).toBe("respond");
    expect(r1.targetAgent).toBe("blue");
    expect(r1.next.mode).toBe("active");

    // Follow-up within 45s works without repeating "Blue"
    const r2 = stepAmbient(r1.next, "tell me more about 529", 20_000);
    expect(r2.action).toBe("respond");
    expect(r2.targetAgent).toBe("blue");

    // After 45s silence -> relaxes back to Quiet Ambient standby
    const r3 = stepAmbient(r2.next, "random room chatter", 70_000);
    expect(r3.action).toBe("ignore");
    expect(r3.next.mode).toBe("standby");
  });

  test("pulls a specialist agent into the call with join chime and dismisses with leave chime", () => {
    const s0 = createAmbientState(45_000);
    const r1 = stepAmbient(s0, "Blue, pull Reviewer into the call", 1000);
    expect(r1.action).toBe("join_agent");
    expect(r1.targetAgent).toBe("reviewer");
    expect(r1.chime).toBe("join");
    expect(r1.next.joinedAgents).toEqual(["reviewer"]);

    const r2 = stepAmbient(r1.next, "Reviewer, should we drop 517?", 5000);
    expect(r2.action).toBe("respond");
    expect(r2.targetAgent).toBe("reviewer");

    const r3 = stepAmbient(r2.next, "Thanks Reviewer, you can drop", 10_000);
    expect(r3.action).toBe("leave_agent");
    expect(r3.chime).toBe("leave");
    expect(r3.next.joinedAgents).toEqual([]);
  });
});
