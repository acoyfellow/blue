import { describe, expect, test } from "bun:test";
import { classifyInboundTapback, normalizeTargetGuid } from "../src/tapback-control";
import { classifyInboundAttachment, formatInboundMediaContext } from "../src/inbound-media";
import { renderOgCardHtml } from "../src/og-card";
import { buildEventCard } from "../src/event-card";
import { renderCardSvg } from "../src/card-svg";
import { generateIcs } from "../src/ics";
import { TriageAckTracker } from "../src/ack-cleanup";

describe("GP-15..GP-20 bleeding-edge SMS golden paths", () => {
  test("GP-15: maps inbound Tapbacks on PR cards & replies to 1-thumb control actions", () => {
    expect(normalizeTargetGuid("p:0/ABC-123")).toBe("ABC-123");
    expect(normalizeTargetGuid("bp:XYZ-999")).toBe("XYZ-999");

    const approve = classifyInboundTapback(2001, "p:0/GUID-1", "default > reviewer — Live Review Card PR #529");
    expect(approve.action).toBe("approve");
    expect(approve.promptForAgent).toContain("APPROVE");

    const reject = classifyInboundTapback(2002, "p:0/GUID-1", "PR #517 external draft");
    expect(reject.action).toBe("reject");

    const expand = classifyInboundTapback(2005, "p:0/GUID-2", "Shipped triage classifier");
    expect(expand.action).toBe("expand_deeper");

    const pin = classifyInboundTapback(2004, "p:0/GUID-3", "Key architecture decision");
    expect(pin.action).toBe("pin_memory");

    const socialLove = classifyInboundTapback(2000, "p:0/GUID-4", "Nice work!");
    expect(socialLove.action).toBe("ignore");
  });

  test("GP-16: classifies inbound voice notes, screenshots, and PDFs cleanly", () => {
    const vn = classifyInboundAttachment("~/Library/Messages/Attachments/ab/Audio Message.caf", "audio/x-caf", 48120, "/Users/jordan");
    expect(vn.kind).toBe("voice_note");
    expect(vn.resolvedPath).toBe("/Users/jordan/Library/Messages/Attachments/ab/Audio Message.caf");

    const img = classifyInboundAttachment("~/Library/Messages/Attachments/cd/IMG_1024.HEIC", "image/heic", 210000, "/Users/jordan");
    expect(img.kind).toBe("image");

    const ctx = formatInboundMediaContext([vn, img], "Check this");
    expect(ctx).toContain("[Inbound voice_note:");
    expect(ctx).toContain("[Inbound image:");
    expect(ctx).toContain("Check this");
  });

  test("GP-17: renders valid OpenGraph Apple Rich Link Preview Card HTML", () => {
    const html = renderOgCardHtml({
      id: "pr-529",
      title: "cloudflare/mcp #529",
      description: "Waiting on 3 comments from @geoquant",
      imageUrl: "https://blue-voice.customer0.dev/card/pr-529.png",
      targetUrl: "https://github.com/cloudflare/mcp/pull/529",
    });
    expect(html).toContain('property="og:title" content="cloudflare/mcp #529"');
    expect(html).toContain('property="og:image" content="https://blue-voice.customer0.dev/card/pr-529.png"');
    expect(html).toContain("Open Live View");
  });

  test("GP-18: builds Event -> Retina Card -> Tapback Loop SVG", () => {
    const opts = buildEventCard({
      kind: "pr_review",
      source: "default > reviewer",
      headline: "PR #529 updated",
      lines: ["@@ -10,2 +10,3 @@", "+const ok = true;"],
    });
    expect(opts.mode).toBe("diff");
    expect(opts.subtitle).toContain("👍 approve/go");
    const svg = renderCardSvg(opts);
    expect(svg).toContain("PR REVIEW CARD");
  });

  test("GP-19: generates valid RFC 5545 .ics native Apple Calendar invite", () => {
    const ics = generateIcs({
      summary: "Ambient Blue Demo, Live",
      start: new Date("2026-12-16T15:00:00Z"),
      end: new Date("2026-12-16T15:30:00Z"),
      location: "FaceTime Audio",
    });
    expect(ics).toContain("BEGIN:VCALENDAR");
    expect(ics).toContain("SUMMARY:Ambient Blue Demo\\, Live");
    expect(ics).toContain("DTSTART:20261216T150000Z");
    expect(ics).toContain("END:VCALENDAR");
  });

  test("GP-20: TriageAckTracker suppresses stale acks once real reply lands", () => {
    const tracker = new TriageAckTracker();
    tracker.schedule(300);
    expect(tracker.canSendAck(300)).toBe(true);
    const res = tracker.markReplied(300);
    expect(res.suppressedAck).toBe(true);
    expect(tracker.canSendAck(300)).toBe(false);

    tracker.schedule(301);
    tracker.markAckSent(301, 302);
    expect(tracker.canSendAck(301)).toBe(false);
    expect(tracker.markReplied(301).needsCleanup).toBe(true);
  });
});
