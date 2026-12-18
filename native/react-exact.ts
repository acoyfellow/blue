// Exact-bubble Tapback for one inbound row. Usage: bun native/react-exact.ts <rowid> <reaction>
// One attempt, no retry. Refuses unless: row is newest non-reaction message, inbound, owner 1:1 chat,
// no prior outgoing reaction/removal on its GUID, native preflight matches the 3-message tail.
// Prints one JSON line. Never prints message text.
import { Database } from "bun:sqlite";
import { homedir } from "node:os";
import { join } from "node:path";
import { decodeAttributedBody } from "../src/attributed-body";

const OWNER = "+12152601407";
const TITLE_SHA12 = "ec7d56a01607";
const BIN = join(homedir(), "blue/native/blue-ux-exact");
const ALLOWED = new Set(["love", "like", "dislike", "laugh", "emphasis", "question"]);
const t0 = performance.now();
const out = (o: Record<string, unknown>) => { console.log(JSON.stringify({ event: "react_exact", ms: Math.round(performance.now() - t0), ...o })); };

const rowid = Number(process.argv[2]);
const reaction = String(process.argv[3] || "");
if (!Number.isSafeInteger(rowid) || !ALLOWED.has(reaction)) { out({ result: "refused", reason: "bad_args" }); process.exit(3); }

const db = new Database(join(homedir(), "Library/Messages/chat.db"), { readonly: true });
const norm = (s: string | null) => (s ?? "").normalize("NFC").replace(/\s+/g, " ").trim();
const reactionsOn = (g: string) => (db.query(
  "SELECT rowid r, associated_message_guid g, associated_message_type t, is_sent s, is_delivered d, error e FROM message WHERE is_from_me=1 AND associated_message_type BETWEEN 2000 AND 3999 AND associated_message_guid LIKE ?",
).all("%" + g) as any[]).filter((x) => String(x.g ?? "").replace(/^(?:p:\d+\/|bp:)/i, "") === g);

const row = db.query("SELECT m.rowid r, m.guid g, m.is_from_me me, j.chat_id c FROM message m JOIN chat_message_join j ON j.message_id=m.rowid WHERE m.rowid=?").get(rowid) as any;
if (!row || row.me !== 0 || !/^[A-Za-z0-9-]{8,64}$/.test(row.g)) { out({ rowid, result: "refused", reason: "not_inbound" }); process.exit(3); }
const peers = db.query("SELECT h.id FROM chat_handle_join j JOIN handle h ON h.rowid=j.handle_id WHERE j.chat_id=?").all(row.c) as any[];
if (peers.length !== 1 || peers[0].id !== OWNER) { out({ rowid, result: "refused", reason: "not_owner_direct" }); process.exit(3); }
if (reactionsOn(row.g).length) { out({ rowid, result: "refused", reason: "already_reacted" }); process.exit(3); }
const newest = (db.query("SELECT max(rowid) r FROM message WHERE COALESCE(associated_message_type,0)=0").get() as any).r;
if (newest !== rowid) { out({ rowid, result: "refused", reason: "not_newest" }); process.exit(3); }
const tail = (db.query("SELECT m.rowid r, m.text t, m.attributedBody ab, m.is_from_me me FROM message m JOIN chat_message_join j ON j.message_id=m.rowid WHERE j.chat_id=? AND COALESCE(m.associated_message_type,0)=0 ORDER BY m.rowid DESC LIMIT 3").all(row.c) as any[]).reverse();
const texts = tail.map((y) => norm(y.t ?? decodeAttributedBody(y.ab)));
if (!tail.length || tail[tail.length - 1].r !== rowid || texts.some((t) => !t)) { out({ rowid, result: "refused", reason: "tail_unreadable" }); process.exit(3); }
const stdin = Buffer.from(JSON.stringify({ v: 2, guid: row.g, chat: { titleSha12: TITLE_SHA12 }, tail: tail.map((y, i) => ({ text: texts[i], fromMe: !!y.me })) }));

const pf = Bun.spawnSync([BIN, "react-preflight", "-"], { stdin, timeout: 1200 });
if (pf.exitCode !== 0) { out({ rowid, result: "refused", reason: "preflight_" + (/"reason":"([a-z_]+)"/.exec(pf.stdout.toString())?.[1] ?? "failed") }); process.exit(3); }
if (reactionsOn(row.g).length) { out({ rowid, result: "refused", reason: "already_reacted_late" }); process.exit(3); }

const r = Bun.spawnSync([BIN, "react", reaction, "--expect-stdin"], { stdin, timeout: 1500 });
const td = performance.now();
const dispatched = r.exitCode === 0 && r.stdout.toString().includes('"tapback_dispatched"');
if (!dispatched) { out({ rowid, result: "not_dispatched", code: r.exitCode, reason: /"reason":"([a-z_]+)"/.exec(r.stdout.toString())?.[1] ?? null }); process.exit(1); }
let rows: any[] = [];
while (performance.now() - td < 4000) { rows = reactionsOn(row.g); if (rows.length && rows[0].d) break; Bun.sleepSync(60); }
const status = !rows.length ? "no_row" : rows.length > 1 ? "multiple_rows" : rows[0].e ? "error" : rows[0].d ? "remote_delivered" : rows[0].s ? "sent" : "applied_local";
out({ rowid, result: status, type: rows[0]?.t ?? null, receiptMs: Math.round(performance.now() - td) });
process.exit(status === "remote_delivered" ? 0 : 1);
