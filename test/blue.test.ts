import { Database } from 'bun:sqlite';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  appleDateToIso,
  decodeAttributedBody,
  listChats,
  normalizeHandle,
  recentMessages,
  redactOtp,
  searchMessages,
  sendMessage,
} from '../src/index.ts';

let dir: string;
let dbPath: string;
let auditPath: string;

function makeAttributedBody(text: string): Uint8Array {
  const prefix = new TextEncoder().encode('streamtyped\x00NSString\x01\x94\x84\x01+');
  const body = new TextEncoder().encode(text);
  const out = new Uint8Array(prefix.length + 1 + body.length);
  out.set(prefix, 0);
  out[prefix.length] = body.length;
  out.set(body, prefix.length + 1);
  return out;
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'blue-test-'));
  dbPath = join(dir, 'chat.db');
  auditPath = join(dir, 'audit.jsonl');

  const db = new Database(dbPath);
  db.exec(`
    CREATE TABLE handle (ROWID INTEGER PRIMARY KEY, id TEXT);
    CREATE TABLE chat (ROWID INTEGER PRIMARY KEY, guid TEXT, chat_identifier TEXT, display_name TEXT, service_name TEXT);
    CREATE TABLE message (
      ROWID INTEGER PRIMARY KEY,
      guid TEXT,
      text TEXT,
      attributedBody BLOB,
      is_from_me INTEGER,
      handle_id INTEGER,
      service TEXT,
      date INTEGER
    );
    CREATE TABLE chat_message_join (chat_id INTEGER, message_id INTEGER);
  `);

  db.query('INSERT INTO handle (ROWID, id) VALUES (1, ?)').run('+14155550100');
  db.query('INSERT INTO chat (ROWID, guid, chat_identifier, display_name, service_name) VALUES (1, ?, ?, ?, ?)').run(
    'iMessage;-;+14155550100',
    '+14155550100',
    'Jordan',
    'iMessage',
  );

  // 2026-01-01T00:00:00Z in Apple nanoseconds
  const appleNs = (Date.UTC(2026, 0, 1) - Date.UTC(2001, 0, 1)) * 1_000_000;

  db.query(
    'INSERT INTO message (ROWID, guid, text, attributedBody, is_from_me, handle_id, service, date) VALUES (1, ?, ?, ?, 0, 1, ?, ?)',
  ).run('g1', 'hey are you around?', null, 'iMessage', appleNs);

  db.query(
    'INSERT INTO message (ROWID, guid, text, attributedBody, is_from_me, handle_id, service, date) VALUES (2, ?, ?, ?, 0, 1, ?, ?)',
  ).run('g2', null, makeAttributedBody('decoded from attributedBody'), 'iMessage', appleNs + 5_000_000_000);

  db.query(
    'INSERT INTO message (ROWID, guid, text, attributedBody, is_from_me, handle_id, service, date) VALUES (3, ?, ?, ?, 0, 1, ?, ?)',
  ).run('g3', 'Your Cloudflare verification code is 849201. Do not share.', null, 'SMS', appleNs + 10_000_000_000);

  db.query('INSERT INTO chat_message_join VALUES (1, 1), (1, 2), (1, 3)').run();
  db.close();
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('blue', () => {
  test('decodes attributedBody blobs cleanly', () => {
    expect(decodeAttributedBody(makeAttributedBody('hello blue'))).toBe('hello blue');
    expect(decodeAttributedBody(null)).toBeNull();
  });

  test('converts Apple nanosecond timestamps to ISO', () => {
    const appleNs = (Date.UTC(2026, 0, 1) - Date.UTC(2001, 0, 1)) * 1_000_000;
    expect(appleDateToIso(appleNs)).toBe('2026-01-01T00:00:00.000Z');
  });

  test('reads text + attributedBody and redacts OTP codes by default', () => {
    const msgs = recentMessages({ dbPath, limit: 10 });
    expect(msgs).toHaveLength(3);
    expect(msgs[0]?.text).toBe('hey are you around?');
    expect(msgs[1]?.text).toBe('decoded from attributedBody');
    expect(msgs[2]?.text).toBe('Your Cloudflare verification code is [REDACTED_OTP]. Do not share.');
  });

  test('redactOtp leaves ordinary numbers untouched', () => {
    expect(redactOtp('Meet me at 1420 Market St at 2026')).toBe('Meet me at 1420 Market St at 2026');
    expect(redactOtp('Your login OTP is 992811')).toBe('Your login OTP is [REDACTED_OTP]');
  });

  test('lists chats and searches across attributedBody messages', () => {
    const chats = listChats({ dbPath });
    expect(chats[0]?.displayName).toBe('Jordan');

    const hits = searchMessages({ dbPath, query: 'attributedBody' });
    expect(hits).toHaveLength(1);
    expect(hits[0]?.rowId).toBe(2);
  });

  test('enforces default-deny allowlist, dry-run, and audit log on send', async () => {
    expect(normalizeHandle('(415) 555-0100')).toBe('+14155550100');

    await expect(
      sendMessage({ to: '+14155550100', text: 'hi', policy: { allowlist: [], dryRun: true } }),
    ).rejects.toThrow('POLICY_DENIED');

    const receipt = await sendMessage({
      to: '415-555-0100',
      text: 'on my way',
      policy: { allowlist: ['+14155550100'], dryRun: true, auditLogPath: auditPath },
    });
    expect(receipt.ok).toBe(true);
    expect(receipt.dryRun).toBe(true);

    const log = readFileSync(auditPath, 'utf8').trim();
    expect(log).toContain('"action":"send"');
    expect(log).toContain('"dryRun":true');
  });
});

import { evaluateIncoming, isMentioned, renderLaunchdPlist } from '../src/index.ts';

describe('blue multi-agent & 3-way group chats', () => {
  const baseMsg = {
    rowId: 100,
    guid: 'g100',
    text: '@air check status',
    isFromMe: false,
    handle: '+12152601407',
    chatIdentifier: 'chat886511648930193441',
    service: 'iMessage',
    timestamp: '2026-12-14T12:00:00.000Z',
  };

  test('requires @mention or @all in 3-way group chats and resets hop counter on human message', () => {
    expect(isMentioned('@air run tests', 'air')).toBe(true);
    expect(isMentioned('@all sync up', 'air')).toBe(true);
    expect(isMentioned('@imac run tests', 'air')).toBe(false);

    const allowed = evaluateIncoming(
      baseMsg,
      { name: 'air', owners: ['+12152601407'], peers: ['imac@icloud.com'], maxAgentHops: 2 },
      2,
    );
    expect(allowed.allow).toBe(true);
    expect(allowed.nextHopCount).toBe(0);

    const ignored = evaluateIncoming(
      { ...baseMsg, text: '@imac take this one' },
      { name: 'air', owners: ['+12152601407'], peers: ['imac@icloud.com'], maxAgentHops: 2 },
      0,
    );
    expect(ignored.allow).toBe(false);
  });

  test('caps consecutive agent-to-agent hops to prevent infinite loops', () => {
    const peerMsg = { ...baseMsg, handle: 'imac@icloud.com', text: '@air your turn' };
    const hop1 = evaluateIncoming(peerMsg, { name: 'air', owners: ['+12152601407'], peers: ['imac@icloud.com'], maxAgentHops: 2 }, 0);
    expect(hop1.allow).toBe(true);
    expect(hop1.nextHopCount).toBe(1);

    const hop2 = evaluateIncoming(peerMsg, { name: 'air', owners: ['+12152601407'], peers: ['imac@icloud.com'], maxAgentHops: 2 }, 1);
    expect(hop2.allow).toBe(true);
    expect(hop2.nextHopCount).toBe(2);

    const blocked = evaluateIncoming(peerMsg, { name: 'air', owners: ['+12152601407'], peers: ['imac@icloud.com'], maxAgentHops: 2 }, 2);
    expect(blocked.allow).toBe(false);
  });

  test('renders launchd plist with owners and peers', () => {
    const plist = renderLaunchdPlist({
      agentName: 'air',
      cliPath: '/Users/jordan/blue/src/cli.ts',
      owners: ['+12152601407'],
      peers: ['imac@icloud.com'],
      auditLogPath: '/Users/jordan/.config/blue/audit-air.jsonl',
    });
    expect(plist).toContain('dev.acoyfellow.blue.air');
    expect(plist).toContain('+12152601407,imac@icloud.com');
  });
});

import { createBrainFromEnv } from '../src/index.ts';

describe('blue pluggable brain hook', () => {
  const sample = {
    rowId: 1,
    guid: 'g1',
    text: 'hello',
    isFromMe: false,
    handle: '+12152601407',
    chatIdentifier: '+12152601407',
    service: 'iMessage',
    timestamp: '2026-12-14T12:00:00.000Z',
  };

  test('defaults to echo brain when no env hook is set', async () => {
    const brain = createBrainFromEnv('air', {});
    expect(await brain(sample)).toBe('[air] heard: hello');
  });

  test('supports BLUE_BRAIN_CMD stdin/stdout hook', async () => {
    const brain = createBrainFromEnv('air', { BLUE_BRAIN_CMD: 'cat | sed "s/.*/custom-reply/"' });
    expect(await brain(sample)).toBe('custom-reply');
  });
});
