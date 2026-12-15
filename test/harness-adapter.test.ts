import { describe, expect, test } from "bun:test";
import { dispatchToHarness, resolveHarnessMode } from "../src/harness-adapter";

describe("universal harness adapter (webhook / CLI / zero-key demo)", () => {
  test("resolves mode cleanly from env", () => {
    expect(resolveHarnessMode({})).toBe("demo");
    expect(resolveHarnessMode({ BLUE_SMS_CMD: "claude -p" })).toBe("cmd");
    expect(resolveHarnessMode({ BLUE_SMS_WEBHOOK_URL: "http://localhost:8787/sms" })).toBe("webhook");
  });

  test("demo mode works with zero API keys", async () => {
    const res = await dispatchToHarness({ from: "+15550101001", text: "Hello Blue", rowid: 1 }, {});
    expect(res.ok).toBe(true);
    expect(res.mode).toBe("demo");
    expect(res.reply).toContain("Hello Blue");
  });
});
