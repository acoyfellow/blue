// GP-23: 1-Tap Apple Maps / CarPlay Location Cards.
// Generates an Apple Maps universal URL (renders natively as an interactive Map Card in iMessage)
// and an optional Apple .loc.vcf vCard for direct 1-tap CarPlay / Apple Maps navigation.

export interface MapPinOptions {
  name: string;
  address?: string;
  lat?: number;
  lng?: number;
}

export function buildAppleMapsUrl(opts: MapPinOptions): string {
  const params = new URLSearchParams();
  if (typeof opts.lat === "number" && typeof opts.lng === "number") {
    params.set("ll", `${opts.lat.toFixed(6)},${opts.lng.toFixed(6)}`);
  }
  if (opts.address) {
    params.set("address", opts.address);
  }
  params.set("q", opts.name);
  return `https://maps.apple.com/?${params.toString()}`;
}

export function buildLocationVcard(opts: MapPinOptions): string {
  const url = buildAppleMapsUrl(opts);
  const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/;/g, "\\;").replace(/,/g, "\\,");
  const lines = [
    "BEGIN:VCARD",
    "VERSION:3.0",
    "PRODID:-//acoyfellow//blue//EN",
    `N:;${esc(opts.name)};;;`,
    `FN:${esc(opts.name)}`,
    `item1.URL;type=pref:${url}`,
    "item1.X-ABLabel:map url",
  ];
  if (opts.address) {
    lines.push(`ADR;TYPE=HOME:;;${esc(opts.address)};;;;`);
  }
  lines.push("END:VCARD");
  return lines.join("\r\n") + "\r\n";
}
