// GP-17: Native Apple Rich Link Preview Card HTML generator (LPLinkMetadata / OpenGraph).
// Served on blue-voice.customer0.dev/card/<id> so Messages.app renders a native tappable card.

export interface OgCardOptions {
  id: string;
  title: string;
  description: string;
  imageUrl: string;
  targetUrl?: string;
  badge?: string;
}

function escHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function renderOgCardHtml(opts: OgCardOptions): string {
  const title = escHtml(opts.title);
  const desc = escHtml(opts.description);
  const img = escHtml(opts.imageUrl);
  const badge = escHtml(opts.badge ?? "acoyfellow/blue");
  const cta = opts.targetUrl
    ? `<a class="btn" href="${escHtml(opts.targetUrl)}">Open Live View →</a>`
    : "";

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${title}</title>
  <meta property="og:type" content="website" />
  <meta property="og:title" content="${title}" />
  <meta property="og:description" content="${desc}" />
  <meta property="og:image" content="${img}" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${title}" />
  <meta name="twitter:description" content="${desc}" />
  <meta name="twitter:image" content="${img}" />
  <style>
    body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b1120;color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,sans-serif;padding:24px}
    .card{max-width:680px;width:100%;background:#111827;border:1px solid #1e293b;border-radius:18px;overflow:hidden;box-shadow:0 24px 60px rgba(0,0,0,.45)}
    img{display:block;width:100%;height:auto;border-bottom:1px solid #1e293b}
    .body{padding:20px 24px}
    .badge{display:inline-block;font-size:12px;font-weight:700;color:#38bdf8;letter-spacing:.04em;text-transform:uppercase;margin-bottom:8px}
    h1{margin:0 0 8px;font-size:22px}
    p{margin:0 0 16px;color:#94a3b8;line-height:1.5}
    .btn{display:inline-block;padding:10px 16px;border-radius:10px;background:#0284c7;color:#fff;text-decoration:none;font-weight:600}
  </style>
</head>
<body>
  <main class="card">
    <img src="${img}" alt="${title}" />
    <div class="body">
      <div class="badge">${badge}</div>
      <h1>${title}</h1>
      <p>${desc}</p>
      ${cta}
    </div>
  </main>
</body>
</html>`;
}
