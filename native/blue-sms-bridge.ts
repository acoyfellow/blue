import { Database } from "bun:sqlite";
import { readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const OWNER = process.env.BLUE_OWNER || "+12152601407";
const MYAX_HOST = process.env.BLUE_MYAX_HOST || "my.ax.cloudflare.dev";
const SESSION_FILE = join(homedir(), ".config/blue/active-sms-session.txt");
const CHAT_DB = join(homedir(), "Library/Messages/chat.db");

function getSessionId(): string {
  try {
    if (existsSync(SESSION_FILE)) {
      const s = readFileSync(SESSION_FILE, "utf8").trim();
      if (s) return s;
    }
  } catch {}
  return process.env.BLUE_SESSION_ID || "";
}

function getCfAccessToken(): string {
  const proc = Bun.spawnSync(["/opt/homebrew/bin/cloudflared", "access", "token", `-app=https://${MYAX_HOST}`]);
  return proc.stdout.toString().trim();
}

function decodeAttributedBody(buf: Uint8Array | null): string {
  if (!buf || buf.length === 0) return "";
  const s = Buffer.from(buf).toString("utf8");
  const idx = s.indexOf("NSString");
  if (idx === -1) return "";
  const tail = s.slice(idx + 8);
  const m = tail.match(/[\x20-\x7E\u00A0-\uFFFF]{2,}/);
  return m ? m[0].replace(/^\+/, "").trim() : "";
}

async function injectToMyAx(sessionId: string, rowid: number, sender: string, text: string) {
  if (!sessionId) return;
  const tok = getCfAccessToken();
  const url = `https://${MYAX_HOST}/api/sessions/${encodeURIComponent(sessionId)}/inject`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "cf-access-token": tok,
    },
    body: JSON.stringify({
      content: `[SMS from ${sender}] ${text}`,
      clientMsgId: `blue-sms:${rowid}`,
    }),
  });
  console.log(JSON.stringify({ event: "sms_injected", rowid, sessionId, status: res.status, text: text.slice(0, 80), ts: new Date().toISOString() }));
}

const db = new Database(CHAT_DB, { readonly: true });
let lastRowId = (db.query("SELECT COALESCE(MAX(ROWID), 0) AS m FROM message").get() as { m: number }).m;
console.log(JSON.stringify({ event: "sms_bridge_started", lastRowId, owner: OWNER, sessionId: getSessionId(), ts: new Date().toISOString() }));

const query = db.query(`
  SELECT m.ROWID as rowid, m.text as text, m.attributedBody as attributedBody, h.id as sender
  FROM message m
  LEFT JOIN handle h ON m.handle_id = h.ROWID
  WHERE m.ROWID > ? AND m.is_from_me = 0
  ORDER BY m.ROWID ASC
`);

setInterval(async () => {
  try {
    const rows = query.all(lastRowId) as Array<{ rowid: number; text: string | null; attributedBody: Uint8Array | null; sender: string | null }>;
    for (const r of rows) {
      lastRowId = Math.max(lastRowId, r.rowid);
      const sender = (r.sender || "").trim();
      if (!sender.includes(OWNER.replace(/^\+1/, ""))) continue;
      const body = (r.text || "").trim() || decodeAttributedBody(r.attributedBody);
      if (!body) continue;
      await injectToMyAx(getSessionId(), r.rowid, sender, body);
    }
  } catch (err) {
    console.error(JSON.stringify({ event: "sms_poll_error", error: String(err) }));
  }
}, 1500);
