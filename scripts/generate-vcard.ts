#!/usr/bin/env bun
// CLI: bun run scripts/generate-vcard.ts --name Blue --handle jordan@coey.dev [--photo /path/to/avatar.jpg] [--out /tmp/Blue.vcf]
import { readFileSync, writeFileSync } from "node:fs";
import { buildVCard } from "../src/vcard";

const args = process.argv.slice(2);
function getFlag(flag: string, fallback = ""): string {
  const idx = args.indexOf(flag);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : fallback;
}

const name = getFlag("--name", "Blue");
const handle = getFlag("--handle", process.env.BLUE_AGENT_HANDLE || "jordan@coey.dev");
const org = getFlag("--org", "acoyfellow/blue");
const note = getFlag("--note", "Your Open-Source AI Contact — FaceTime, iMessage, CarPlay, AirPods, Apple Watch.");
const url = getFlag("--url", "https://github.com/acoyfellow/blue");
const photoPath = getFlag("--photo", "");
const outPath = getFlag("--out", `/tmp/${name.replace(/[^A-Za-z0-9_-]/g, "_")}.vcf`);

let photoBase64: string | undefined;
let photoType: "JPEG" | "PNG" | undefined;
if (photoPath) {
  photoBase64 = readFileSync(photoPath).toString("base64");
  photoType = photoPath.toLowerCase().endsWith(".png") ? "PNG" : "JPEG";
}

const vcf = buildVCard({ name, handle, org, note, url, photoBase64, photoType });
writeFileSync(outPath, vcf, "utf8");
console.log(JSON.stringify({ event: "vcard_generated", name, handle, outPath, bytes: Buffer.byteLength(vcf, "utf8"), hasPhoto: Boolean(photoBase64) }));
