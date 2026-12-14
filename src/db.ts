import { Database } from 'bun:sqlite';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { decodeAttributedBody } from './attributed-body.ts';
import { redactOtp } from './policy.ts';

export const DEFAULT_CHAT_DB = join(homedir(), 'Library', 'Messages', 'chat.db');
const APPLE_EPOCH_MS = Date.UTC(2001, 0, 1);

export interface BlueMessage {
  readonly rowId: number;
  readonly guid: string;
  readonly text: string;
  readonly isFromMe: boolean;
  readonly handle: string;
  readonly chatIdentifier: string;
  readonly service: string;
  readonly timestamp: string;
}

export interface BlueChat {
  readonly rowId: number;
  readonly guid: string;
  readonly chatIdentifier: string;
  readonly displayName: string;
  readonly service: string;
  readonly lastMessageAt: string | null;
}

export function appleDateToIso(raw: number | bigint | null | undefined): string {
  if (raw === null || raw === undefined) return new Date(APPLE_EPOCH_MS).toISOString();
  const n = typeof raw === 'bigint' ? Number(raw) : raw;
  if (!Number.isFinite(n) || n === 0) return new Date(APPLE_EPOCH_MS).toISOString();
  // macOS 10.13+ stores nanoseconds since 2001-01-01; older DBs store seconds.
  const ms = Math.abs(n) > 1e12 ? Math.floor(n / 1e6) : n * 1000;
  return new Date(APPLE_EPOCH_MS + ms).toISOString();
}

interface RawMessageRow {
  rowId: number;
  guid: string;
  text: string | null;
  attributedBody: Uint8Array | null;
  isFromMe: number;
  handle: string | null;
  chatIdentifier: string | null;
  service: string | null;
  date: number | null;
}

function mapRow(row: RawMessageRow, shouldRedact: boolean): BlueMessage | null {
  const rawText = (row.text && row.text.trim() ? row.text : decodeAttributedBody(row.attributedBody)) ?? '';
  if (!rawText) return null;
  return {
    rowId: row.rowId,
    guid: row.guid,
    text: shouldRedact ? redactOtp(rawText) : rawText,
    isFromMe: row.isFromMe === 1,
    handle: row.handle ?? 'me',
    chatIdentifier: row.chatIdentifier ?? row.handle ?? '',
    service: row.service ?? 'iMessage',
    timestamp: appleDateToIso(row.date),
  };
}

export function openChatDb(dbPath = DEFAULT_CHAT_DB): Database {
  return new Database(dbPath, { readonly: true });
}

export function recentMessages(opts: {
  dbPath?: string;
  limit?: number;
  chat?: string;
  sinceRowId?: number;
  redactOtp?: boolean;
} = {}): BlueMessage[] {
  const db = openChatDb(opts.dbPath);
  const limit = Math.min(Math.max(opts.limit ?? 20, 1), 200);
  const shouldRedact = opts.redactOtp ?? true;
  try {
    const clauses: string[] = [];
    const params: (string | number)[] = [];
    if (opts.sinceRowId !== undefined) {
      clauses.push('m.ROWID > ?');
      params.push(opts.sinceRowId);
    }
    if (opts.chat) {
      clauses.push('(c.chat_identifier = ? OR h.id = ?)');
      params.push(opts.chat, opts.chat);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const sql = `
      SELECT
        m.ROWID AS rowId,
        m.guid AS guid,
        m.text AS text,
        m.attributedBody AS attributedBody,
        m.is_from_me AS isFromMe,
        h.id AS handle,
        c.chat_identifier AS chatIdentifier,
        m.service AS service,
        m.date AS date
      FROM message m
      LEFT JOIN handle h ON m.handle_id = h.ROWID
      LEFT JOIN chat_message_join cmj ON cmj.message_id = m.ROWID
      LEFT JOIN chat c ON c.ROWID = cmj.chat_id
      ${where}
      ORDER BY m.ROWID DESC
      LIMIT ?
    `;
    const rows = db.query<RawMessageRow, (string | number)[]>(sql).all(...params, limit);
    return rows
      .map((r) => mapRow(r, shouldRedact))
      .filter((m): m is BlueMessage => m !== null)
      .reverse();
  } finally {
    db.close();
  }
}

export function searchMessages(opts: {
  query: string;
  dbPath?: string;
  limit?: number;
  redactOtp?: boolean;
}): BlueMessage[] {
  const q = opts.query.trim().toLowerCase();
  if (!q) return [];
  // Scan recent window so attributedBody-only messages are also searchable.
  const scanLimit = Math.min(Math.max((opts.limit ?? 20) * 10, 200), 1000);
  const msgs = recentMessages({ dbPath: opts.dbPath, limit: scanLimit, redactOtp: opts.redactOtp });
  return msgs.filter((m) => m.text.toLowerCase().includes(q)).slice(-(opts.limit ?? 20));
}

export function listChats(opts: { dbPath?: string; limit?: number } = {}): BlueChat[] {
  const db = openChatDb(opts.dbPath);
  const limit = Math.min(Math.max(opts.limit ?? 30, 1), 200);
  try {
    const sql = `
      SELECT
        c.ROWID AS rowId,
        c.guid AS guid,
        c.chat_identifier AS chatIdentifier,
        COALESCE(
          NULLIF(c.display_name, ''),
          NULLIF(GROUP_CONCAT(DISTINCT h.id), ''),
          c.chat_identifier
        ) AS displayName,
        c.service_name AS service,
        MAX(m.date) AS lastDate
      FROM chat c
      LEFT JOIN chat_message_join cmj ON cmj.chat_id = c.ROWID
      LEFT JOIN message m ON m.ROWID = cmj.message_id
      LEFT JOIN handle h ON h.ROWID = m.handle_id
      GROUP BY c.ROWID
      ORDER BY lastDate DESC
      LIMIT ?
    `;
    const rows = db
      .query<
        { rowId: number; guid: string; chatIdentifier: string; displayName: string; service: string | null; lastDate: number | null },
        [number]
      >(sql)
      .all(limit);
    return rows.map((r) => ({
      rowId: r.rowId,
      guid: r.guid,
      chatIdentifier: r.chatIdentifier,
      displayName: r.displayName,
      service: r.service ?? 'iMessage',
      lastMessageAt: r.lastDate ? appleDateToIso(r.lastDate) : null,
    }));
  } finally {
    db.close();
  }
}

export function watchMessages(opts: {
  dbPath?: string;
  intervalMs?: number;
  sinceRowId?: number;
  redactOtp?: boolean;
  onMessage: (msg: BlueMessage) => void | Promise<void>;
}): { stop: () => void } {
  let watermark = opts.sinceRowId ?? recentMessages({ dbPath: opts.dbPath, limit: 1, redactOtp: false }).at(-1)?.rowId ?? 0;
  let running = true;

  const tick = async () => {
    if (!running) return;
    const incoming = recentMessages({
      dbPath: opts.dbPath,
      sinceRowId: watermark,
      limit: 50,
      redactOtp: opts.redactOtp,
    });
    for (const msg of incoming) {
      if (msg.rowId > watermark) watermark = msg.rowId;
      await opts.onMessage(msg);
    }
  };

  const timer = setInterval(() => {
    void tick();
  }, opts.intervalMs ?? 1500);

  return {
    stop: () => {
      running = false;
      clearInterval(timer);
    },
  };
}
