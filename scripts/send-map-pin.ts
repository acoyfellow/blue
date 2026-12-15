#!/usr/bin/env bun
// GP-23: CLI to generate an Apple Maps universal URL + .loc.vcf card for 1-tap CarPlay/Maps nav.
// Usage: bun run scripts/send-map-pin.ts --name "La Colombe" --address "1335 Frankford Ave, Philadelphia, PA" [--lat 39.9712 --lng -75.1342]

import { writeFileSync } from "node:fs";
import { buildAppleMapsUrl, buildLocationVcard } from "../src/maps-card";

const args = process.argv.slice(2);
function getFlag(flag: string, fallback = ""): string {
  const idx = args.indexOf(flag);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : fallback;
}

const name = getFlag("--name", "");
const address = getFlag("--address", "");
const lat = getFlag("--lat", "") ? Number(getFlag("--lat")) : undefined;
const lng = getFlag("--lng", "") ? Number(getFlag("--lng")) : undefined;
const out = getFlag("--out", "");

if (!name) {
  console.error("Usage: bun run scripts/send-map-pin.ts --name <place> [--address <addr>] [--lat <n> --lng <n>] [--out /tmp/pin.loc.vcf]");
  process.exit(1);
}

const url = buildAppleMapsUrl({ name, address: address || undefined, lat, lng });
if (out) {
  writeFileSync(out, buildLocationVcard({ name, address: address || undefined, lat, lng }), "utf8");
}
console.log(JSON.stringify({ event: "map_pin_ready", name, url, vcard: out || null }));
