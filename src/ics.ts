// GP-19: Native Apple .ics Calendar Invite Card generator (RFC 5545).
// Sending a .ics via blue-send-media.sh renders a native 1-tap "Add to Calendar" card in iMessage.

export interface CalendarInviteOptions {
  uid?: string;
  summary: string;
  start: Date;
  end: Date;
  location?: string;
  description?: string;
}

function fmtUtc(d: Date): string {
  return d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

function escIcs(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;");
}

export function generateIcs(opts: CalendarInviteOptions): string {
  const uid = opts.uid ?? `blue-${opts.start.getTime()}@acoyfellow.blue`;
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//acoyfellow//blue//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${uid}`,
    `DTSTAMP:${fmtUtc(new Date())}`,
    `DTSTART:${fmtUtc(opts.start)}`,
    `DTEND:${fmtUtc(opts.end)}`,
    `SUMMARY:${escIcs(opts.summary)}`,
  ];
  if (opts.location) lines.push(`LOCATION:${escIcs(opts.location)}`);
  if (opts.description) lines.push(`DESCRIPTION:${escIcs(opts.description)}`);
  lines.push("END:VEVENT", "END:VCALENDAR");
  return lines.join("\r\n") + "\r\n";
}
