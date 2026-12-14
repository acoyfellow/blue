import { Database } from 'bun:sqlite';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BLUE_MCP_APPS, BLUE_MCP_TOOLS, handleMcpRequest, startMcpHttpServer } from '../src/index.ts';

let dir = '';
let dbPath = '';
let auditPath = '';
let voiceAuditPath = '';

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'blue-mcp-test-'));
  dbPath = join(dir, 'chat.db');
  auditPath = join(dir, 'audit-air.jsonl');
  voiceAuditPath = join(dir, 'audit-voice.jsonl');

  const db = new Database(dbPath);
  db.exec(`
    CREATE TABLE handle (ROWID INTEGER PRIMARY KEY, id TEXT, service TEXT);
    CREATE TABLE chat (ROWID INTEGER PRIMARY KEY, guid TEXT, chat_identifier TEXT, display_name TEXT, service_name TEXT);
    CREATE TABLE message (ROWID INTEGER PRIMARY KEY, guid TEXT, text TEXT, attributedBody BLOB, handle_id INTEGER, is_from_me INTEGER, service TEXT, date INTEGER);
    CREATE TABLE chat_message_join (chat_id INTEGER, message_id INTEGER);
    INSERT INTO handle (ROWID, id, service) VALUES (1, '+12152601407', 'iMessage');
    INSERT INTO chat (ROWID, guid, chat_identifier, display_name, service_name) VALUES (1, 'iMessage;-;+12152601407', '+12152601407', 'Jordan', 'iMessage');
    INSERT INTO message (ROWID, guid, text, handle_id, is_from_me, service, date) VALUES (1, 'm1', 'ping from phone', 1, 0, 'iMessage', 787400000000000000);
    INSERT INTO chat_message_join (chat_id, message_id) VALUES (1, 1);
  `);
  db.close();

  writeFileSync(auditPath, `${JSON.stringify({ ts: '2026-12-14T12:00:00Z', to: '+12152601407', ok: true })}\n`);
  writeFileSync(voiceAuditPath, `${JSON.stringify({ ts: '2026-12-14T12:01:00Z', event: 'inbound_answered', caller: '+12152601407' })}\n`);
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('blue MCP server + MCP Apps + Streamable HTTP', () => {
  test('exposes all tools with MCP App UI metadata and serves all ui://blue/* resources', async () => {
    const ctx = { dbPath, allowlist: ['+12152601407'], owners: ['+12152601407'], auditLogPath: auditPath, voiceAuditPath };

    const init = await handleMcpRequest({ jsonrpc: '2.0', id: 1, method: 'initialize' }, ctx);
    expect((init?.result as Record<string, unknown>).capabilities).toEqual({ tools: {}, resources: {} });

    const toolsRes = await handleMcpRequest({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, ctx);
    const tools = (toolsRes?.result as { tools: typeof BLUE_MCP_TOOLS }).tools;
    expect(tools.length).toBe(15);
    expect(tools.some((t) => t.name === 'blue_voice_call')).toBe(true);
    expect(tools.some((t) => t.name === 'blue_iphone_snapshot')).toBe(true);

    const resList = await handleMcpRequest({ jsonrpc: '2.0', id: 3, method: 'resources/list' }, ctx);
    const resources = (resList?.result as { resources: { uri: string }[] }).resources;
    expect(resources.map((r) => r.uri)).toEqual(BLUE_MCP_APPS.map((a) => a.uri));

    const threadHtml = await handleMcpRequest(
      { jsonrpc: '2.0', id: 4, method: 'resources/read', params: { uri: 'ui://blue/thread' } },
      ctx,
    );
    const contents = (threadHtml?.result as { contents: { mimeType: string; text: string }[] }).contents;
    expect(contents[0]?.mimeType).toBe('text/html;profile=mcp-app');
    expect(contents[0]?.text).toContain('Blue Bubble Thread');
  });

  test('executes read tools, audit tools, and dry-run allowlisted send over Streamable HTTP with Bearer auth', async () => {
    const srv = startMcpHttpServer({
      port: 0,
      host: '127.0.0.1',
      token: 'secret-test-token',
      ctx: { dbPath, allowlist: ['+12152601407'], owners: ['+12152601407'], auditLogPath: auditPath, voiceAuditPath },
    });
    try {
      const base = `http://127.0.0.1:${srv.port}`;

      const health = await fetch(`${base}/health`).then((r) => r.json());
      expect(health).toMatchObject({ ok: true, server: 'blue', tools: 15, apps: 4 });

      const unauth = await fetch(`${base}/mcp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      });
      expect(unauth.status).toBe(401);

      const post = (body: Record<string, unknown>) =>
        fetch(`${base}/mcp`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: 'Bearer secret-test-token' },
          body: JSON.stringify(body),
        }).then((r) => r.json());

      const recent = await post({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'blue_recent', arguments: { limit: 5 } },
      });
      expect(recent.result.content[0].text).toContain('ping from phone');

      const audit = await post({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'blue_audit_log', arguments: { limit: 10 } },
      });
      expect(audit.result.content[0].text).toContain('inbound_answered');

      const denied = await post({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'blue_send', arguments: { to: '+19995550100', text: 'nope', dryRun: true } },
      });
      expect(denied.result.isError).toBe(true);
      expect(denied.result.content[0].text).toContain('DENIED');
    } finally {
      srv.stop(true);
    }
  });
});
