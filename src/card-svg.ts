// Retina dark-mode macOS window SVG renderer for iMessage visual cards:
//   - mode: "terminal" -> crisp live cmux / Pi terminal snapshot
//   - mode: "diff"     -> syntax-highlighted PR/MR review card (+green, -red, @@cyan)

export type CardMode = "terminal" | "diff";

export interface CardRenderOptions {
  title: string;
  subtitle?: string;
  body: string;
  mode?: CardMode;
  maxLines?: number;
  width?: number;
}

function escXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function stripAnsi(s: string): string {
  return s.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, "");
}

function lineStyle(line: string, mode: CardMode): { fill: string; bg?: string } {
  if (mode === "diff") {
    if (line.startsWith("+") && !line.startsWith("+++")) return { fill: "#4ade80", bg: "rgba(34,197,94,0.12)" };
    if (line.startsWith("-") && !line.startsWith("---")) return { fill: "#f87171", bg: "rgba(239,68,68,0.12)" };
    if (line.startsWith("@@")) return { fill: "#38bdf8", bg: "rgba(56,189,248,0.12)" };
    if (line.startsWith("diff ") || line.startsWith("+++") || line.startsWith("---")) return { fill: "#cbd5e1" };
  }
  if (/^\s*\$/.test(line)) return { fill: "#38bdf8" };
  if (/(pass|ok|approved|green|clean|done)/i.test(line)) return { fill: "#86efac" };
  if (/(fail|error|blocked|timeout|warn)/i.test(line)) return { fill: "#fca5a5" };
  return { fill: "#e2e8f0" };
}

export function renderCardSvg(opts: CardRenderOptions): string {
  const mode: CardMode = opts.mode ?? "terminal";
  const width = opts.width ?? 1080;
  const maxLines = opts.maxLines ?? 34;
  const rawLines = stripAnsi(opts.body)
    .replace(/\r\n/g, "\n")
    .split("\n")
    .slice(-maxLines);

  const lineHeight = 26;
  const padX = 28;
  const headerH = 62;
  const footerH = 34;
  const height = headerH + rawLines.length * lineHeight + footerH + 24;

  const renderedLines = rawLines
    .map((raw, i) => {
      const clipped = raw.length > 102 ? raw.slice(0, 101) + "…" : raw;
      const y = headerH + 24 + i * lineHeight;
      const st = lineStyle(clipped, mode);
      const bgRect = st.bg
        ? `<rect x="16" y="${y - 18}" width="${width - 32}" height="${lineHeight}" rx="4" fill="${st.bg}"/>`
        : "";
      return `${bgRect}<text x="${padX}" y="${y}" font-family="Menlo, SF Mono, Monaco, monospace" font-size="16" fill="${st.fill}" xml:space="preserve">${escXml(clipped)}</text>`;
    })
    .join("\n");

  const badge = mode === "diff" ? "PR REVIEW CARD" : "LIVE TERMINAL";
  const badgeColor = mode === "diff" ? "#38bdf8" : "#4ade80";

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0b1120"/>
      <stop offset="100%" stop-color="#111827"/>
    </linearGradient>
  </defs>
  <rect width="${width}" height="${height}" rx="18" fill="url(#bg)"/>
  <rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="17" fill="none" stroke="#1e293b" stroke-width="2"/>
  <rect x="0" y="0" width="${width}" height="${headerH}" rx="18" fill="#0f172a"/>
  <circle cx="28" cy="31" r="7" fill="#ef4444"/>
  <circle cx="52" cy="31" r="7" fill="#f59e0b"/>
  <circle cx="76" cy="31" r="7" fill="#22c55e"/>
  <text x="104" y="36" font-family="-apple-system, BlinkMacSystemFont, Helvetica Neue, sans-serif" font-size="18" font-weight="600" fill="#f8fafc">${escXml(opts.title)}</text>
  <rect x="${width - 178}" y="17" width="154" height="28" rx="14" fill="rgba(56,189,248,0.14)" stroke="${badgeColor}" stroke-width="1"/>
  <text x="${width - 101}" y="36" text-anchor="middle" font-family="Menlo, monospace" font-size="12" font-weight="700" fill="${badgeColor}">${badge}</text>
  ${renderedLines}
  <text x="${padX}" y="${height - 14}" font-family="-apple-system, sans-serif" font-size="13" fill="#64748b">${escXml(opts.subtitle ?? "acoyfellow/blue • reply inline to act")}</text>
</svg>`;
}
