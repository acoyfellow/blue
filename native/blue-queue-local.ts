import { Database } from "bun:sqlite";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { parseSwitchboardCommand, matchSession, formatThreadsList, type SessionSummary } from "../src/switchboard";
import { classifyReaction } from "../src/reaction-classifier";
import { extractSharedUrl } from "../src/url-share";
import { pickSlowAck } from "../src/slow-ack";
import { triageMessage } from "../src/triage";
import { evaluateImagentHealth } from "../src/watchdog";
import { applyConferenceMutation, parseConferenceCommand, type ConferenceState } from "../src/conference";
import { classifyInboundTapback, normalizeTargetGuid } from "../src/tapback-control";
import { classifyInboundAttachment, formatInboundMediaContext } from "../src/inbound-media";
import { TriageAckTracker } from "../src/ack-cleanup";
const ackTracker = new TriageAckTracker();
import { parseGroupConcierge, formatGroupCatchupPrompt } from "../src/group-concierge";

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
  return process.env.BLUE_SESSION_ID || "573c1e95-c516-4dae-979f-9bb508e71103";
}

function setSessionId(id: string) {
  mkdirSync(dirname(SESSION_FILE), { recursive: true });
  writeFileSync(SESSION_FILE, `${id.trim()}\n`, "utf8");
  // Hand off voice bridge immediately so SMS & Voice stay on the same thread
  const uid = process.getuid ? process.getuid() : 501;
  Bun.spawnSync(["launchctl", "kickstart", "-k", `gui/${uid}/dev.acoyfellow.blue.bridge`]);
}

function getCfAccessToken(): string {
  const proc = Bun.spawnSync(["/opt/homebrew/bin/cloudflared", "access", "token", `-app=https://${MYAX_HOST}`]);
  return proc.stdout.toString().trim();
}

function sendSmsReply(to: string, text: string) {
  const script = `on run argv
  set targetHandle to item 1 of argv
  set msgBody to item 2 of argv
  tell application "Messages"
    set targetService to 1st account whose service type = iMessage
    set targetBuddy to participant targetHandle of targetService
    send msgBody to targetBuddy
  end tell
end run`;
  Bun.spawnSync(["osascript", "-e", script, to, text]);
}

async function listMyAxSessions(): Promise<SessionSummary[]> {
  const tok = getCfAccessToken();
  const res = await fetch(`https://${MYAX_HOST}/api/sessions?limit=10`, {
    headers: { "cf-access-token": tok },
  });
  if (!res.ok) return [];
  const data = (await res.json()) as { result?: { sessions?: SessionSummary[] } };
  return data?.result?.sessions ?? [];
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

function markThreadRead() {
  try {
    Bun.spawn([
      "osascript",
      "-e",
      'tell application "Messages" to activate\ntell application "System Events" to tell process "Messages" to click menu item "Mark as Read" of menu "Conversation" of menu bar 1',
    ], { stdout: "ignore", stderr: "ignore" });
  } catch {}
}

const SLOW_ACK_MS = Number(process.env.BLUE_SLOW_ACK_MS || "10000");
let pendingAckTimer: ReturnType<typeof setTimeout> | null = null;
let lastSlowAckIdx: number | undefined = undefined;



function readInboundAttachments(rowid: number) {
  try {
    const rows = db.query(`
      SELECT a.filename, a.mime_type, a.total_bytes
      FROM message_attachment_join maj
      JOIN attachment a ON a.ROWID = maj.attachment_id
      WHERE maj.message_id = ?
    `).all(rowid) as Array<{ filename: string; mime_type: string; total_bytes: number }>;
    return rows.filter((r) => r.filename).map((r) => classifyInboundAttachment(r.filename, r.mime_type || "", r.total_bytes || 0));
  } catch {
    return [];
  }
}

function readMessageTextByGuid(guid: string): string {
  try {
    const row = db.query("SELECT text FROM message WHERE guid = ? LIMIT 1").get(guid) as { text: string | null } | null;
    return row?.text || "";
  } catch {
    return "";
  }
}

const CONF_PATH = join(homedir(), ".config/blue/conference.json");
function loadConference(): ConferenceState {
  try {
    if (existsSync(CONF_PATH)) {
      const parsed = JSON.parse(readFileSync(CONF_PATH, "utf8"));
      if (parsed && Array.isArray(parsed.participants)) return parsed;
    }
  } catch {}
  return { host: "blue", participants: [] };
}
function saveConference(state: ConferenceState) {
  try {
    writeFileSync(CONF_PATH, JSON.stringify(state, null, 2));
  } catch {}
}


let typingHeartbeatTimer: ReturnType<typeof setInterval> | null = null;
let lastReactAt = 0;
const REACT_COOLDOWN_MS = 5_000;
function stopTypingHeartbeat() {
  if (typingHeartbeatTimer) {
    clearInterval(typingHeartbeatTimer);
    typingHeartbeatTimer = null;
  }
}
function startTypingHeartbeat(inboundRowId: number) {
  stopTypingHeartbeat();
  const startedAt = Date.now();
  triggerUx(["typing", "on"]);
  typingHeartbeatTimer = setInterval(() => {
    try {
      if (Date.now() - startedAt > 90_000) {
        stopTypingHeartbeat();
        return;
      }
      const sent = db.query("SELECT COUNT(*) as cnt FROM message WHERE is_from_me = 1 AND ROWID > ? AND COALESCE(associated_message_type, 0) = 0").get(inboundRowId) as { cnt: number };
      if (sent && sent.cnt > 0) {
        stopTypingHeartbeat();
        return;
      }
      triggerUx(["typing", "on"]);
    } catch {
      stopTypingHeartbeat();
    }
  }, 12_000);
}


function buildTriageContext() {
  try {
    const now = Date.now();
    const recent = db.query(`
      SELECT is_from_me, text, date
      FROM message
      WHERE COALESCE(associated_message_type, 0) = 0 AND text IS NOT NULL AND length(trim(text)) > 0
      ORDER BY ROWID DESC LIMIT 5
    `).all() as Array<{ is_from_me: number; text: string; date: number }>;
    const mapped = recent.map((r) => {
      const tsMs = APPLE_EPOCH_MS + Math.floor(r.date / 1e6);
      return { from: (r.is_from_me === 1 ? "blue" : "owner") as "blue" | "owner", text: r.text.slice(0, 120), ageSec: Math.max(0, Math.round((now - tsMs) / 1000)) };
    });
    const burstCount = mapped.filter((m) => m.from === "owner" && m.ageSec <= 15).length;
    const lastBlue = mapped.find((m) => m.from === "blue");
    return { burstCount, secondsSinceLastReply: lastBlue?.ageSec, recentMessages: mapped };
  } catch {
    return { burstCount: 1 };
  }
}

function scheduleSlowTurnAck(inboundRowId: number, delayMs = SLOW_ACK_MS, customText?: string) {
  ackTracker.schedule(inboundRowId);
  if (pendingAckTimer) clearTimeout(pendingAckTimer);
  pendingAckTimer = setTimeout(() => {
    pendingAckTimer = null;
    try {
      const replied = db.query("SELECT 1 FROM message WHERE ROWID > ? AND is_from_me = 1 AND COALESCE(associated_message_type, 0) = 0 LIMIT 1").get(inboundRowId);
      if (replied) return;
      triggerUx(["typing", "off"]);
      const ack = pickSlowAck(lastSlowAckIdx);
      lastSlowAckIdx = ack.index;
      const msg = customText || ack.text;
      const uxBin = join(homedir(), "blue/native/blue-ux");
      const r = existsSync(uxBin) ? Bun.spawnSync([uxBin, "reply", msg]) : null;
      if (!r || r.exitCode !== 0) sendSmsReply(OWNER, msg);
      setTimeout(() => triggerUx(["typing", "on"]), 500);
      setTimeout(() => triggerUx(["typing", "on"]), 600);
      console.log(JSON.stringify({ event: "slow_turn_ack_sent", inboundRowId, ts: new Date().toISOString() }));
    } catch {}
  }, delayMs);
}

function triggerUx(args: string[]) {
  const bin = join(homedir(), "blue/native/blue-ux");
  if (!existsSync(bin)) return;
  try { Bun.spawn([bin, ...args], { stdout: "ignore", stderr: "ignore" }); } catch {}
}

async function injectToMyAx(sessionId: string, rowid: number, sender: string, text: string) {
  if (!sessionId) throw Error("missing session");
  const tok = getCfAccessToken();
  const url = `https://${MYAX_HOST}/api/sessions/${encodeURIComponent(sessionId)}/inject`;
  const res = await fetch(url, { signal: AbortSignal.timeout(20000), redirect:"error",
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
  if (!res.ok) throw Error(`inject HTTP ${res.status}`);
  console.log(JSON.stringify({ event: "sms_injected", rowid, sessionId, status: res.status, text: text.slice(0, 80), ts: new Date().toISOString() }));
}

let lastInboundAt = 0;

async function handleInbound(rowid: number, sender: string, body: string) {
  const cmd = parseSwitchboardCommand(body);
  if (cmd.kind === "threads") {
    const sessions = await listMyAxSessions();
    sendSmsReply(OWNER, formatThreadsList(sessions, getSessionId()));
    console.log(JSON.stringify({ event: "switchboard_threads", count: sessions.length, ts: new Date().toISOString() }));
    return;
  }
  if (cmd.kind === "status") {
    const active = getSessionId();
    sendSmsReply(OWNER, `Blue Switchboard active thread: ${active.slice(0, 8)} (${active}).\nCommands: /threads, /switch <num|name|id>, /new`);
    return;
  }
  if (cmd.kind === "new") {
    const freshId = crypto.randomUUID();
    setSessionId(freshId);
    sendSmsReply(OWNER, `Switched SMS + Voice to new thread ${freshId.slice(0, 8)}.`);
    if (cmd.title) {
      await injectToMyAx(freshId, rowid, sender, cmd.title);
    }
    console.log(JSON.stringify({ event: "switchboard_new", sessionId: freshId, ts: new Date().toISOString() }));
    return;
  }
  if (cmd.kind === "switch") {
    const sessions = await listMyAxSessions();
    const hit = matchSession(sessions, cmd.query);
    if (!hit) {
      sendSmsReply(OWNER, `No thread matched "${cmd.query}". Reply /threads to see active threads.`);
      return;
    }
    setSessionId(hit.id);
    sendSmsReply(OWNER, `Switched SMS + Voice -> ${hit.name || "Untitled"} (${hit.id.slice(0, 8)}).`);
    console.log(JSON.stringify({ event: "switchboard_switch", sessionId: hit.id, name: hit.name, ts: new Date().toISOString() }));
    return;
  }
  markThreadRead();
  const triage = await triageMessage(cmd.text, { ctx: buildTriageContext() });
  console.log(JSON.stringify({ event: "triage", rowid, complexity: triage.complexity, intent: triage.intent, urgency: triage.urgency, burstStrategy: triage.burstStrategy, reaction: triage.reaction, ackDelayMs: triage.ackDelayMs, score: triage.score, source: triage.source, ts: new Date().toISOString() }));
  // Only Tapback if this inbound rowid is still the exact bottom-most message in chat.db (never hit a wrong/outbound bubble)
  const latestMsg = db.query("SELECT ROWID, is_from_me FROM message WHERE COALESCE(associated_message_type, 0) = 0 ORDER BY ROWID DESC LIMIT 1").get() as { ROWID: number; is_from_me: number } | null;
  const nowMs = Date.now();
  if (!failures && latestMsg && latestMsg.ROWID === rowid && latestMsg.is_from_me === 0 && nowMs - lastReactAt >= REACT_COOLDOWN_MS) {
    // Run react synchronously BEFORE typing on + 5s burst cooldown so Cmd+T never toggle-removes on rapid multi-message bursts
    lastReactAt = nowMs;
    const uxBin = join(homedir(), "blue/native/blue-ux");
    const rx = Bun.spawn([process.execPath, join(homedir(), "blue/native/react-exact.ts"), String(rowid), String(triage.reaction)], { stdout: "pipe", stderr: "ignore" }); new Response(rx.stdout).text().then((o) => { if (o.trim()) console.log(o.trim()); }).catch(() => {});
  }
  startTypingHeartbeat(rowid);
  scheduleSlowTurnAck(rowid, triage.ackDelayMs, triage.ackMessage);
  const shared = extractSharedUrl(cmd.text);
  const payload = shared
    ? `[Shared URL: ${shared.url}]${shared.note ? ` ${shared.note}` : ""} (Summarize TL;DR concisely and reply over iMessage with a visual preview if helpful)`
    : cmd.text;
  await injectToMyAx(getSessionId(), rowid, sender, payload);
}

const db = new Database(CHAT_DB, { readonly: true });
import * as queueFs from 'node:fs';
const cursor=join(homedir(),'.config/blue/sms.cursor');
let lastRowId=Number(queueFs.readFileSync(cursor,'utf8').trim());
if(!Number.isSafeInteger(lastRowId)||lastRowId<1) throw Error('invalid cursor');
let busy=false, failures=0,retryAt=0;
console.log(JSON.stringify({ event: "sms_bridge_started", lastRowId, owner: OWNER, sessionId: getSessionId(), ts: new Date().toISOString() }));

const AGENT_NAME = (process.env.BLUE_AGENT_NAME || "blue").toLowerCase();
const MAX_GROUP_HOPS = Number(process.env.BLUE_MAX_HOPS || "2");
const groupHops = new Map<string, number>();

const query = db.query(`
  SELECT m.ROWID as rowid, m.text as text, m.attributedBody as attributedBody, h.id as sender,
         c.style as chat_style, c.chat_identifier as chat_id
  FROM message m
  LEFT JOIN handle h ON m.handle_id = h.ROWID
  LEFT JOIN chat_message_join cmj ON cmj.message_id = m.ROWID
  LEFT JOIN chat c ON c.ROWID = cmj.chat_id
  WHERE m.ROWID > ? AND m.is_from_me = 0 AND COALESCE(m.associated_message_type, 0) = 0
  ORDER BY m.ROWID ASC
`);

setInterval(async () => {
  if(busy || Date.now()<retryAt)return; busy=true;
  try {
    const rows = query.all(lastRowId) as Array<{ rowid: number; text: string | null; attributedBody: Uint8Array | null; sender: string | null; chat_style: number | null; chat_id: string | null }>;
    for (const r of rows) {
      if(r.rowid<=lastRowId)continue; let completed=true; try {
      const sender = (r.sender || "").trim();
      const body = (r.text || "").trim() || decodeAttributedBody(r.attributedBody);
      if (!body) continue;
      const isGroup = r.chat_style === 43;
      const isOwner = sender.includes(OWNER.replace(/^\+1/, ""));
      if (!isGroup && !isOwner) continue;
      if (isGroup) {
        const cid = r.chat_id || "group";
        if (isOwner) groupHops.set(cid, 0);
        const mentioned = new RegExp(`(@${AGENT_NAME}|@all)\b`, "i").test(body);
        if (!mentioned) continue;
        const hops = groupHops.get(cid) ?? 0;
        if (!isOwner && hops >= MAX_GROUP_HOPS) continue;
        if (!isOwner) groupHops.set(cid, hops + 1);
      }
      await handleInbound(r.rowid, sender, body);
      } catch(e){completed=false;throw e} finally {if(completed){queueFs.writeFileSync(cursor+'.tmp',String(r.rowid),{mode:0o600});queueFs.renameSync(cursor+'.tmp',cursor);lastRowId=r.rowid;failures=0;}}

    }
  } catch (err) {
    retryAt=Date.now()+Math.min(60000,2000*2**Math.min(5,failures++)); console.error(JSON.stringify({event:'sms_poll_error',lastRowId,failures,retryAt,error:String(err).slice(0,90)}));
  } finally {busy=false;
  }
}, 1500);

// Self-healing imagent watchdog: checks every 15s for outbound messages stuck at is_sent=0 for >15s
let lastImagentRecoveryAt = 0;
const APPLE_EPOCH_MS = Date.UTC(2001, 0, 1);
setInterval(() => {
  try {
    const now = Date.now();
    const recent = db.query(`
      SELECT ROWID as rowid, is_sent as isSent, date as rawDate
      FROM message
      WHERE is_from_me = 1 AND COALESCE(associated_message_type, 0) = 0
      ORDER BY ROWID DESC LIMIT 5
    `).all() as Array<{ rowid: number; isSent: number; rawDate: number }>;
    const rows = recent
      .map((r) => {
        const tsMs = APPLE_EPOCH_MS + Math.floor(r.rawDate / 1e6);
        return { rowid: r.rowid, isSent: r.isSent, ageMs: Math.max(0, now - tsMs) };
      })
      .filter((r) => r.ageMs < 120_000);
    const decision = evaluateImagentHealth(rows, { stallThresholdMs: 15_000, cooldownMs: 60_000, lastRecoveryAt: lastImagentRecoveryAt, now });
    if (decision.shouldRecover) {
      lastImagentRecoveryAt = now;
      Bun.spawnSync(["killall", "imagent"]);
      console.log(JSON.stringify({ event: "imagent_watchdog_recovered", stuckRowIds: decision.stuckRowIds, ts: new Date().toISOString() }));
    }
  } catch {}
}, 15_000);

let lastTapbackRowId = lastRowId;
setInterval(async () => {
  try {
    const tRows = db.query(`
      SELECT m.ROWID, m.associated_message_type, m.associated_message_guid
      FROM message m
      JOIN handle h ON m.handle_id = h.ROWID
      WHERE m.ROWID > ? AND m.is_from_me = 0
        AND h.id = ?
        AND m.associated_message_type BETWEEN 2000 AND 2005
      ORDER BY m.ROWID ASC
    `).all(lastTapbackRowId, OWNER) as Array<{ ROWID: number; associated_message_type: number; associated_message_guid: string }>;
    for (const tr of tRows) {
      lastTapbackRowId = tr.ROWID;
      const targetGuid = normalizeTargetGuid(tr.associated_message_guid);
      const targetText = readMessageTextByGuid(targetGuid);
      const ev = classifyInboundTapback(tr.associated_message_type, tr.associated_message_guid, targetText);
      console.log(JSON.stringify({ event: "inbound_tapback", rowid: tr.ROWID, action: ev.action, reaction: ev.reactionName, targetGuid, ts: new Date().toISOString() }));
      if (ev.action !== "ignore" && ev.promptForAgent) {
        await handleInboundMessage(tr.ROWID, ev.promptForAgent, false);
      }
    }
  } catch {}
}, 1500);
