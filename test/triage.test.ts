import { describe, expect, test } from "bun:test";
import { triageMessageLocal } from "../src/triage";

describe("blue System-1 complexity & UX triage classifier", () => {
  test("classifies trivial chat/math with long 15s delay so it stays out of the way", () => {
    const t1 = triageMessageLocal("Yes");
    expect(t1.complexity).toBe("trivial");
    expect(t1.ackDelayMs).toBe(15000);

    const t2 = triageMessageLocal("What's 1/393437");
    expect(t2.complexity).toBe("trivial");
    expect(t2.intent).toBe("question");
    expect(t2.reaction).toBe("question");
  });

  test("classifies ops checks as quick/moderate with tailored status ack", () => {
    const t = triageMessageLocal("Check default reviewer pi session and ask if I owe reviews");
    expect(["quick", "moderate", "heavy"]).toContain(t.complexity);
    expect(t.intent).toBe("ops_check");
    expect(t.ackDelayMs).toBeLessThanOrEqual(8000);
    expect(t.ackMessage.toLowerCase()).toMatch(/check|ping|status|live/);
  });

  test("classifies deep research / multi-part builds as heavy with fast 2.5s tailored ack", () => {
    const t1 = triageMessageLocal("Deep creative brainstorm, backed by research, what could 10x, 100x, 1000x interest?");
    expect(t1.complexity).toBe("heavy");
    expect(t1.intent).toBe("research");
    expect(t1.ackDelayMs).toBe(2500);

    const t2 = triageMessageLocal("Build and deploy a new complexity classifier with unit tests and push to GitHub");
    expect(t2.complexity).toBe("heavy");
    expect(t2.intent).toBe("build");
    expect(t2.ackDelayMs).toBe(2500);
  });

  test("classifies bug reports with dislike reaction and diagnostic ack", () => {
    const t = triageMessageLocal("Bug. No attachments coming through on iMessage.");
    expect(t.intent).toBe("bug");
    expect(t.reaction).toBe("dislike");
    expect(t.ackMessage.toLowerCase()).toMatch(/log|diagnos|root cause|live/);
  });
});
