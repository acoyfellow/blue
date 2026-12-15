import { describe, expect, test } from "bun:test";
import { parseSwitchboardCommand, matchSession, formatThreadsList } from "../src/switchboard";

describe("blue switchboard commands", () => {
  test("parses /threads, /status, /new, /switch, and ordinary messages", () => {
    expect(parseSwitchboardCommand("/threads")).toEqual({ kind: "threads" });
    expect(parseSwitchboardCommand("  /STATUS ")).toEqual({ kind: "status" });
    expect(parseSwitchboardCommand("/new")).toEqual({ kind: "new", title: undefined });
    expect(parseSwitchboardCommand("/new Overnight Voice")).toEqual({ kind: "new", title: "Overnight Voice" });
    expect(parseSwitchboardCommand("/switch 2")).toEqual({ kind: "switch", query: "2" });
    expect(parseSwitchboardCommand("/switch assay")).toEqual({ kind: "switch", query: "assay" });
    expect(parseSwitchboardCommand("Ping pong")).toEqual({ kind: "message", text: "Ping pong" });
  });

  test("matches sessions by 1-based index, id prefix, or name substring", () => {
    const sessions = [
      { id: "06f98db8-a474-47f0-b269-bb25b2fef8ee", name: "Default" },
      { id: "573c1e95-c516-4dae-979f-9bb508e71103", name: "Blue Phone Agent" },
      { id: "ef4a3da2-daa1-40fd-8c41-c8e62fff32b0", name: "Overnight Assay" },
    ];
    expect(matchSession(sessions, "1")?.id).toBe("06f98db8-a474-47f0-b269-bb25b2fef8ee");
    expect(matchSession(sessions, "573c1e95")?.id).toBe("573c1e95-c516-4dae-979f-9bb508e71103");
    expect(matchSession(sessions, "assay")?.id).toBe("ef4a3da2-daa1-40fd-8c41-c8e62fff32b0");
    expect(matchSession(sessions, "99")).toBeNull();
  });

  test("formats numbered thread list with active marker", () => {
    const out = formatThreadsList(
      [
        { id: "06f98db8-a474-47f0-b269-bb25b2fef8ee", name: "Default" },
        { id: "573c1e95-c516-4dae-979f-9bb508e71103", name: "Blue Phone" },
      ],
      "573c1e95-c516-4dae-979f-9bb508e71103"
    );
    expect(out).toContain(" 1. Default (06f98db8)");
    expect(out).toContain("*2. Blue Phone (573c1e95)");
  });
});
