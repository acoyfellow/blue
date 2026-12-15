import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { evaluateCallCardAuthority, validateE164 } from "../src/caller-auth";
import { buildDoctorReport } from "../src/doctor";
import { isLocalCallRecordingEnabled } from "../src/recording-policy";

describe("GP-24..GP-26 doctor, strict E.164 AX authority & opt-in recording", () => {
  test("GP-24: buildDoctorReport fails closed if any check fails", () => {
    const ok = buildDoctorReport([{ name: "hal", ok: true, detail: "48kHz" }]);
    expect(ok.ok).toBe(true);
    const bad = buildDoctorReport([
      { name: "hal", ok: true, detail: "ok" },
      { name: "fda", ok: false, detail: "denied", fix: "Grant FDA" },
    ]);
    expect(bad.ok).toBe(false);
    expect(bad.passed).toBe(1);
  });

  test("GP-25: strict E.164 validation rejects emails, names, and suffixes", () => {
    expect(validateE164("+12152601407")).toBe("+12152601407");
    expect(validateE164("jordan@coey.dev")).toBeNull();
    expect(validateE164("Jordan Coeyman")).toBeNull();
    expect(validateE164("2152601407")).toBeNull();
  });

  test("GP-25/GP-26: recorded macOS AX fixture allows exact E.164, denies spoofed display name, fails closed on AMBIGUOUS_ACTION", () => {
    const fixture = JSON.parse(readFileSync("test/fixtures/macos-facetime-notification.json", "utf8"));
    const allow = evaluateCallCardAuthority("+12152601407", fixture.cards, "Accept");
    expect(allow.ok).toBe(true);
    if (allow.ok) expect(allow.cardId).toBe("card-1");

    // Spoofed display name alone must NEVER authorize
    const deny = evaluateCallCardAuthority("+12152601407", [fixture.cards[1]], "Accept");
    expect(deny.ok).toBe(false);
    if (!deny.ok) expect(deny.decision).toBe("DENY");

    // Two matching cards -> fail closed with AMBIGUOUS_ACTION
    const ambig = evaluateCallCardAuthority("+12152601407", [fixture.cards[0], { ...fixture.cards[0], cardId: "card-2" }], "Accept");
    expect(ambig.ok).toBe(false);
    if (!ambig.ok) expect(ambig.decision).toBe("AMBIGUOUS_ACTION");
  });

  test("GP-26: local call recording is strictly OFF by default", () => {
    expect(isLocalCallRecordingEnabled({})).toBe(false);
    expect(isLocalCallRecordingEnabled({ BLUE_RECORD_CALLS: "1" })).toBe(true);
  });
});
