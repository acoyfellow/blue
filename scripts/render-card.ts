#!/usr/bin/env bun
// CLI: bun run scripts/render-card.ts --title "default > reviewer" --mode terminal|diff --in /tmp/body.txt --out /tmp/card.png
import { readFileSync, writeFileSync } from "node:fs";
import { renderCardSvg, type CardMode } from "../src/card-svg";

const args = process.argv.slice(2);
function getFlag(flag: string, fallback = ""): string {
  const idx = args.indexOf(flag);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : fallback;
}

const title = getFlag("--title", "Blue Snapshot");
const subtitle = getFlag("--subtitle", "acoyfellow/blue • reply inline to steer");
const mode = (getFlag("--mode", "terminal") as CardMode) || "terminal";
const inFile = getFlag("--in", "");
const outPng = getFlag("--out", "/tmp/blue-card.png");

const body = inFile ? readFileSync(inFile, "utf8") : await new Response(Bun.stdin.stream()).text();
const svg = renderCardSvg({ title, subtitle, body, mode });
const svgPath = outPng.replace(/\.png$/i, "") + ".svg";
writeFileSync(svgPath, svg, "utf8");

// Convert SVG -> crisp PNG on macOS using qlmanage or rsvg-convert or ffmpeg
let rendered = false;
for (const cmd of [
  ["/opt/homebrew/bin/rsvg-convert", "-o", outPng, svgPath],
  ["/usr/bin/qlmanage", "-t", "-s", "1200", "-o", "/tmp", svgPath],
  ["/opt/homebrew/bin/ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-i", svgPath, outPng],
]) {
  const p = Bun.spawnSync(cmd);
  if (p.exitCode === 0) {
    if (cmd[0].endsWith("qlmanage")) {
      const qlOut = `/tmp/${svgPath.split("/").pop()}.png`;
      Bun.spawnSync(["mv", qlOut, outPng]);
    }
    rendered = true;
    break;
  }
}

console.log(JSON.stringify({ event: "card_rendered", mode, svgPath, outPng, rendered }));
if (!rendered) process.exit(1);
