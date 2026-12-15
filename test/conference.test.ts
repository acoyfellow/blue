import { describe, expect, test } from "bun:test";
import { applyConferenceMutation, parseConferenceCommand, type ConferenceState } from "../src/conference";

describe("blue zero-extra-Apple-ID multi-agent conference", () => {
  const base: ConferenceState = { host: "blue", participants: [] };

  test("joins and drops specialist agents cleanly", () => {
    const c1 = parseConferenceCommand("/join reviewer", base);
    expect(c1).toEqual({ kind: "join", agent: "reviewer" });
    const { next: s1, reply: r1 } = applyConferenceMutation(base, c1 as any);
    expect(s1.participants).toEqual(["reviewer"]);
    expect(r1).toContain("[reviewer]");

    const c2 = parseConferenceCommand("@reviewer check PR #529", s1);
    expect(c2).toEqual({ kind: "addressed", agent: "reviewer", body: "check PR #529" });

    const c3 = parseConferenceCommand("/drop reviewer", s1);
    const { next: s2 } = applyConferenceMutation(s1, c3 as any);
    expect(s2.participants).toEqual([]);
  });

  test("supports natural phrasing ('pull scout into the call')", () => {
    const c = parseConferenceCommand("pull scout into the call", base);
    expect(c).toEqual({ kind: "join", agent: "scout" });
  });

  test("reports roster accurately", () => {
    const state: ConferenceState = { host: "blue", participants: ["reviewer", "scout"] };
    const { reply } = applyConferenceMutation(state, { kind: "roster" });
    expect(reply).toContain("blue (host), reviewer, scout");
  });
});
