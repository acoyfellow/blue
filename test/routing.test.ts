import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  bindTextSession,
  createBrainFromEnv,
  handleMcpRequest,
  recordTextSessionActivity,
  resolveIncomingTextRoute,
} from '../src/index.ts';

let dir = '';
let statePath = '';

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'blue-routing-test-'));
  statePath = join(dir, 'session-state.json');
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('blue SMS & call session routing', () => {
  test('auto-sessionizes cold texts, continues within idle window, rolls over after 2h, and resets on /new', () => {
    const t0 = Date.parse('2026-12-14T09:00:00Z');
    const r1 = resolveIncomingTextRoute('+12152601407', 'check ci', { path: statePath, now: t0 });
    expect(r1).toEqual({ sessionId: null, reason: 'fresh', cleanedText: 'check ci' });

    recordTextSessionActivity('+12152601407', 'sess_morning_1', { path: statePath, now: t0 });

    const t1 = t0 + 15 * 60_000; // +15 mins
    const r2 = resolveIncomingTextRoute('215-260-1407', 'and ship it', { path: statePath, now: t1 });
    expect(r2).toEqual({ sessionId: 'sess_morning_1', reason: 'continuing', cleanedText: 'and ship it' });

    const t2 = t1 + 3 * 60 * 60_000; // +3 hours (> 2h idle window)
    const r3 = resolveIncomingTextRoute('+12152601407', 'new topic later', { path: statePath, now: t2 });
    expect(r3).toEqual({ sessionId: null, reason: 'idle_rollover', cleanedText: 'new topic later' });

    recordTextSessionActivity('+12152601407', 'sess_afternoon_2', { path: statePath, now: t2 });
    const r4 = resolveIncomingTextRoute('+12152601407', '/new start clean on hand', { path: statePath, now: t2 + 60_000 });
    expect(r4).toEqual({ sessionId: null, reason: 'new_command', cleanedText: 'start clean on hand' });
  });

  test('"text me" binds an existing thread sessionId via blue_send so the next reply routes back into it', async () => {
    const ctx = {
      dbPath: join(dir, 'unused.db'),
      allowlist: ['+12152601407'],
      owners: ['+12152601407'],
      sessionStatePath: statePath,
    };

    const sendRes = await handleMcpRequest(
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'blue_send',
          arguments: { to: '+12152601407', text: 'deploy ready — approve?', dryRun: true, sessionId: 'sess_issue_498' },
        },
      },
      ctx,
    );
    expect((sendRes?.result as { isError?: boolean }).isError).toBeUndefined();

    const route = resolveIncomingTextRoute('+12152601407', 'yes ship it', { path: statePath });
    expect(route).toEqual({ sessionId: 'sess_issue_498', reason: 'thread_bound', cleanedText: 'yes ship it' });

    const stRes = await handleMcpRequest(
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'blue_session_state', arguments: {} } },
      ctx,
    );
    const txt = (stRes?.result as { content: { text: string }[] }).content[0]!.text;
    expect(txt).toContain('sess_issue_498');
  });

  test('E2E webhook brain round-trip preserves sessionId across replies and honors /new', async () => {
    const received: Record<string, unknown>[] = [];
    let counter = 0;
    const brainSrv = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      async fetch(req) {
        const body = (await req.json()) as Record<string, unknown>;
        received.push(body);
        const sid = (body.sessionId as string | null) ?? `sess_auto_${++counter}`;
        return Response.json({ reply: `[${sid}] got: ${body.text}`, sessionId: sid });
      },
    });

    try {
      const localState = join(dir, 'e2e-state.json');
      const brain = createBrainFromEnv('air', {
        BLUE_BRAIN_URL: `http://127.0.0.1:${brainSrv.port}/hook`,
        BLUE_SESSION_STATE: localState,
      });

      const baseMsg = {
        rowId: 1,
        guid: 'g1',
        isFromMe: false,
        handle: '+12152601407',
        chatIdentifier: '+12152601407',
        service: 'iMessage',
        timestamp: new Date().toISOString(),
      };

      const a1 = await brain({ ...baseMsg, text: 'first ping' });
      expect(a1).toBe('[sess_auto_1] got: first ping');
      expect(received[0]?.sessionId).toBeNull();
      expect(received[0]?.sessionReason).toBe('fresh');

      const a2 = await brain({ ...baseMsg, rowId: 2, text: 'follow up' });
      expect(a2).toBe('[sess_auto_1] got: follow up');
      expect(received[1]?.sessionId).toBe('sess_auto_1');
      expect(received[1]?.sessionReason).toBe('continuing');

      bindTextSession('+12152601407', 'sess_pinned_99', { path: localState });
      const a3 = await brain({ ...baseMsg, rowId: 3, text: 'approved' });
      expect(a3).toBe('[sess_pinned_99] got: approved');
      expect(received[2]?.sessionReason).toBe('thread_bound');

      const a4 = await brain({ ...baseMsg, rowId: 4, text: '/new fresh topic' });
      expect(a4).toBe('[sess_auto_2] got: fresh topic');
      expect(received[3]?.sessionId).toBeNull();
      expect(received[3]?.sessionReason).toBe('new_command');
    } finally {
      brainSrv.stop(true);
    }
  });
});
