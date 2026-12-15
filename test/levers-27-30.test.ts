import { describe, expect, test } from "bun:test";
import { buildShortcutArgs, validateShortcutName } from "../src/shortcuts-bridge";
import { createCopilotState, evaluateMidCallUtterance, formatWhisperConcise } from "../src/whisper-copilot";
import { BLUE_PROTOCOL_VERSION, createBlueEnvelope } from "../src/blue-protocol";
import { parseHandIntent } from "../src/hand-bridge";

describe("GP-27..GP-30 100x levers (Shortcuts, Mid-Call Whisper, Blue Protocol, Blue+Hand)", () => {
  test("GP-27: validates Apple Shortcuts names safely and blocks shell injection", () => {
    expect(validateShortcutName("Evening Lights Off")).toBe("Evening Lights Off");
    expect(validateShortcutName("bad; rm -rf /")).toBeNull();
    expect(buildShortcutArgs({ name: "Focus Mode" })).toEqual(["run", "Focus Mode"]);
  });

  test("GP-28: Mid-Call Whisper Co-Pilot is opt-in only, enforces cooldown, and keeps whispers concise", () => {
    const off = createCopilotState(false);
    expect(evaluateMidCallUtterance(off, "What commit did we ship?", 1000).shouldWhisper).toBe(false);

    const on = createCopilotState(true, 20_000);
    const r1 = evaluateMidCallUtterance(on, "What commit did we ship on blue?", 10_000);
    expect(r1.shouldWhisper).toBe(true);
    expect(evaluateMidCallUtterance(r1.next, "What version is live?", 15_000).shouldWhisper).toBe(false);
    expect(formatWhisperConcise("one two three four five six seven", 4)).toBe("one two three four…");
  });

  test("GP-29: Blue Protocol stamps blue/v1 version cleanly", () => {
    const env = createBlueEnvelope({ kind: "proactive_whisper", text: "PR 537 is approved", chime: true });
    expect(env.version).toBe(BLUE_PROTOCOL_VERSION);
    expect(env.kind).toBe("proactive_whisper");
  });

  test("GP-30: Blue + Hand bridge routes Mac & USB iPhone intents with destructive confirmation gates", () => {
    const mac = parseHandIntent("open Notes on Mac");
    expect(mac?.device).toBe("mac");
    expect(mac?.tool).toBe("hand_activate");
    expect(mac?.requiresConfirm).toBe(false);

    const ios = parseHandIntent("on iphone: delete the draft email");
    expect(ios?.device).toBe("ios_usb");
    expect(ios?.requiresConfirm).toBe(true);
  });
});
