import { describe, expect, test } from "bun:test";
import { parseGroupConcierge, formatGroupCatchupPrompt } from "../src/group-concierge";

describe("blue silent group-chat concierge", () => {
  test("stays 100% silent when agent is not mentioned", () => {
    expect(parseGroupConcierge("Anyone want tacos tonight?")).toEqual({ kind: "ignore" });
    expect(parseGroupConcierge("Hey @scout can you check this?", "blue")).toEqual({ kind: "ignore" });
  });

  test("parses @blue summarize [N] and @blue catchup with clamped bounds", () => {
    expect(parseGroupConcierge("@blue summarize")).toEqual({ kind: "summarize", limit: 50 });
    expect(parseGroupConcierge("@blue catchup 120")).toEqual({ kind: "summarize", limit: 120 });
    expect(parseGroupConcierge("@blue tldr 999")).toEqual({ kind: "summarize", limit: 200 });
    expect(parseGroupConcierge("@blue summary 2")).toEqual({ kind: "summarize", limit: 5 });
  });

  test("responds normally when @blue or @all is mentioned with a task", () => {
    expect(parseGroupConcierge("@blue find a good sushi spot in Philly")).toEqual({
      kind: "respond",
      prompt: "find a good sushi spot in Philly",
    });
    expect(parseGroupConcierge("@all status?")).toEqual({
      kind: "respond",
      prompt: "status?",
    });
  });

  test("redacts OTP codes when formatting group catch-up transcript", () => {
    const out = formatGroupCatchupPrompt(
      [
        { sender: "Alex", text: "My login code is 482910 don't share" },
        { sender: "Sam", text: "Dinner at 7pm works" },
      ],
      "Weekend Crew",
    );
    expect(out).toContain("Weekend Crew");
    expect(out).not.toContain("482910");
    expect(out).toContain("[REDACTED_OTP]");
    expect(out).toContain("Dinner at 7pm works");
  });
});
