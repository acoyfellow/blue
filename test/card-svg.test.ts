import { describe, expect, test } from "bun:test";
import { renderCardSvg } from "../src/card-svg";

describe("blue retina terminal & PR diff card renderer", () => {
  test("renders terminal mode SVG with escaped XML and title", () => {
    const svg = renderCardSvg({
      title: "default > reviewer",
      body: "$ bash tick-scan.sh\n0 reviews owed <ok>",
      mode: "terminal",
    });
    expect(svg).toContain("<svg");
    expect(svg).toContain("default &gt; reviewer");
    expect(svg).toContain("LIVE TERMINAL");
    expect(svg).toContain("&lt;ok&gt;");
  });

  test("renders diff mode SVG with green/red/cyan highlights", () => {
    const svg = renderCardSvg({
      title: "cloudflare/mcp #529",
      body: "@@ -10,3 +10,4 @@\n-oldLine()\n+newLine()",
      mode: "diff",
    });
    expect(svg).toContain("PR REVIEW CARD");
    expect(svg).toContain("#4ade80"); // added line green
    expect(svg).toContain("#f87171"); // removed line red
    expect(svg).toContain("#38bdf8"); // hunk cyan
  });
});
