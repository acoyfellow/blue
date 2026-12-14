import { existsSync, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { DEFAULT_CHAT_DB, listChats, recentMessages, searchMessages } from './db.ts';
import { iosUsbAdapter, placeVoiceCall, readActiveCall, speakToLoopback } from './fleet.ts';
import { BLUE_MCP_APPS, getMcpApp } from './mcp-apps.ts';
import { normalizeHandle } from './policy.ts';
import { bindTextSession, loadSessionState } from './routing.ts';
import { type MessageService, sendMessage } from './send.ts';

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface McpContext {
  dbPath: string;
  allowlist: string[];
  owners: string[];
  auditLogPath?: string;
  voiceAuditPath?: string;
  iosBin?: string;
  voiceBin?: string;
  sessionStatePath?: string;
  activeCallPath?: string;
}

export const BLUE_MCP_TOOLS = [
  {
    name: 'blue_chats',
    description: 'List recent iMessage/SMS conversations from macOS Messages (read-only).',
    inputSchema: { type: 'object', properties: { limit: { type: 'number' } } },
    _meta: { ui: { resourceUri: 'ui://blue/thread' } },
  },
  {
    name: 'blue_recent',
    description: 'Read recent iMessage/SMS messages (read-only, OTP codes redacted by default).',
    inputSchema: {
      type: 'object',
      properties: { limit: { type: 'number' }, chat: { type: 'string' }, sinceRowId: { type: 'number' } },
    },
    _meta: { ui: { resourceUri: 'ui://blue/thread' } },
  },
  {
    name: 'blue_search',
    description: 'Search recent iMessage/SMS history including attributedBody messages.',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string' }, limit: { type: 'number' } },
      required: ['query'],
    },
    _meta: { ui: { resourceUri: 'ui://blue/thread' } },
  },
  {
    name: 'blue_send',
    description: 'Send an iMessage or SMS to an explicitly allowlisted recipient (BLUE_ALLOW).',
    inputSchema: {
      type: 'object',
      properties: {
        to: { type: 'string' },
        text: { type: 'string' },
        service: { type: 'string', enum: ['iMessage', 'SMS'] },
        dryRun: { type: 'boolean' },
        sessionId: { type: 'string', description: 'Optional existing conversation id so the next reply routes back into this thread ("text me").' },
      },
      required: ['to', 'text'],
    },
    _meta: { ui: { resourceUri: 'ui://blue/thread' } },
  },
  {
    name: 'blue_ask',
    description: 'Send an iMessage question to an allowlisted owner and wait for their next blue-bubble reply.',
    inputSchema: {
      type: 'object',
      properties: {
        to: { type: 'string' },
        question: { type: 'string' },
        timeoutSecs: { type: 'number', description: 'Max seconds to wait for a reply (default 60, max 300).' },
        sessionId: { type: 'string', description: 'Optional existing conversation id to bind this exchange to.' },
      },
      required: ['to', 'question'],
    },
    _meta: { ui: { resourceUri: 'ui://blue/thread' } },
  },
  {
    name: 'blue_voice_call',
    description: 'Place an outbound FaceTime Audio call to an allowlisted owner, optionally bound to an existing conversation sessionId.',
    inputSchema: {
      type: 'object',
      properties: {
        to: { type: 'string' },
        sessionId: { type: 'string', description: 'Optional existing conversation id to attach this call to.' },
      },
      required: ['to'],
    },
    _meta: { ui: { resourceUri: 'ui://blue/voice' } },
  },
  {
    name: 'blue_voice_speak',
    description: 'Speak text into the Blue Voice Loopback virtual microphone during an active FaceTime Audio call.',
    inputSchema: {
      type: 'object',
      properties: { text: { type: 'string' }, device: { type: 'string' }, voice: { type: 'string' } },
      required: ['text'],
    },
    _meta: { ui: { resourceUri: 'ui://blue/voice' } },
  },
  {
    name: 'blue_voice_log',
    description: 'Read recent inbound/outbound FaceTime Audio call events from the voice audit JSONL log.',
    inputSchema: { type: 'object', properties: { limit: { type: 'number' } } },
    _meta: { ui: { resourceUri: 'ui://blue/voice' } },
  },
  {
    name: 'blue_iphone_doctor',
    description: 'Check tethered USB iPhone health (model, iOS version, battery, Developer Mode) via hand-ios-ax.',
    inputSchema: { type: 'object', properties: { udid: { type: 'string' } } },
    _meta: { ui: { resourceUri: 'ui://blue/iphone' } },
  },
  {
    name: 'blue_iphone_apps',
    description: 'List installed apps on the tethered USB iPhone.',
    inputSchema: { type: 'object', properties: { udid: { type: 'string' }, type: { type: 'string' } } },
    _meta: { ui: { resourceUri: 'ui://blue/iphone' } },
  },
  {
    name: 'blue_iphone_launch',
    description: 'Launch an app by bundle identifier on the tethered USB iPhone.',
    inputSchema: {
      type: 'object',
      properties: { bundle: { type: 'string' }, udid: { type: 'string' } },
      required: ['bundle'],
    },
    _meta: { ui: { resourceUri: 'ui://blue/iphone' } },
  },
  {
    name: 'blue_iphone_snapshot',
    description: 'Read the live UI Accessibility tree of the tethered USB iPhone via axAuditDaemon.',
    inputSchema: { type: 'object', properties: { udid: { type: 'string' }, limit: { type: 'number' } } },
    _meta: { ui: { resourceUri: 'ui://blue/iphone' } },
  },
  {
    name: 'blue_iphone_screenshot',
    description: 'Capture a PNG screenshot of the tethered USB iPhone via DVT.',
    inputSchema: { type: 'object', properties: { udid: { type: 'string' }, out: { type: 'string' } } },
    _meta: { ui: { resourceUri: 'ui://blue/iphone' } },
  },
  {
    name: 'blue_session_state',
    description: 'Inspect current iMessage text-session bindings and active FaceTime call session state.',
    inputSchema: { type: 'object', properties: {} },
    _meta: { ui: { resourceUri: 'ui://blue/audit' } },
  },
  {
    name: 'blue_audit_log',
    description: 'Read recent security audit entries across iMessage and FaceTime voice logs.',
    inputSchema: { type: 'object', properties: { limit: { type: 'number' } } },
    _meta: { ui: { resourceUri: 'ui://blue/audit' } },
  },
] as const;

function readJsonlTail(path: string | undefined, limit = 30): Record<string, unknown>[] {
  if (!path || !existsSync(path)) return [];
  const lines = readFileSync(path, 'utf8').trim().split('\n').filter(Boolean);
  return lines.slice(-limit).map((line) => {
    try {
      return JSON.parse(line) as Record<string, unknown>;
    } catch {
      return { raw: line };
    }
  });
}

async function askAndWait(
  ctx: McpContext,
  to: string,
  question: string,
  timeoutSecs = 60,
): Promise<Record<string, unknown>> {
  const before = recentMessages({ dbPath: ctx.dbPath, limit: 1, chat: to });
  const startRow = before[0]?.rowId ?? 0;
  const sent = await sendMessage({
    to,
    text: question,
    service: 'iMessage',
    policy: { allowlist: ctx.allowlist, auditLogPath: ctx.auditLogPath },
  });
  const targetNorm = normalizeHandle(to);
  const deadline = Date.now() + Math.min(Math.max(timeoutSecs, 5), 300) * 1000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1200));
    const incoming = recentMessages({ dbPath: ctx.dbPath, limit: 10, sinceRowId: startRow }).filter(
      (m) => !m.isFromMe && normalizeHandle(m.handle) === targetNorm,
    );
    if (incoming.length > 0) {
      const reply = incoming[incoming.length - 1]!;
      return { ok: true, sent, reply: reply.text, rowId: reply.rowId, timestamp: reply.timestamp };
    }
  }
  return { ok: false, timeout: true, sent };
}

export async function handleMcpRequest(req: JsonRpcRequest, ctx: McpContext): Promise<Record<string, unknown> | null> {
  if (req.method === 'notifications/initialized') return null;

  if (req.method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id: req.id,
      result: {
        protocolVersion: '2025-03-26',
        capabilities: { tools: {}, resources: {} },
        serverInfo: { name: 'blue', version: '0.2.0' },
      },
    };
  }

  if (req.method === 'tools/list') {
    return { jsonrpc: '2.0', id: req.id, result: { tools: BLUE_MCP_TOOLS } };
  }

  if (req.method === 'resources/list') {
    return {
      jsonrpc: '2.0',
      id: req.id,
      result: {
        resources: BLUE_MCP_APPS.map(({ uri, name, description, mimeType }) => ({ uri, name, description, mimeType })),
      },
    };
  }

  if (req.method === 'resources/read') {
    const uri = String(req.params?.uri ?? '');
    const app = getMcpApp(uri);
    if (!app) {
      return { jsonrpc: '2.0', id: req.id, error: { code: -32002, message: `Resource not found: ${uri}` } };
    }
    return {
      jsonrpc: '2.0',
      id: req.id,
      result: { contents: [{ uri: app.uri, mimeType: app.mimeType, text: app.html }] },
    };
  }

  if (req.method === 'tools/call') {
    const name = String(req.params?.name ?? '');
    const args = (req.params?.arguments ?? {}) as Record<string, unknown>;
    try {
      let data: unknown;
      const iphone = iosUsbAdapter({
        udid: typeof args.udid === 'string' ? args.udid : undefined,
        bin: ctx.iosBin,
      });

      if (name === 'blue_chats') {
        data = listChats({ dbPath: ctx.dbPath, limit: typeof args.limit === 'number' ? args.limit : undefined });
      } else if (name === 'blue_recent') {
        data = recentMessages({
          dbPath: ctx.dbPath,
          limit: typeof args.limit === 'number' ? args.limit : undefined,
          chat: typeof args.chat === 'string' ? args.chat : undefined,
          sinceRowId: typeof args.sinceRowId === 'number' ? args.sinceRowId : undefined,
        });
      } else if (name === 'blue_search') {
        data = searchMessages({
          dbPath: ctx.dbPath,
          query: String(args.query ?? ''),
          limit: typeof args.limit === 'number' ? args.limit : undefined,
        });
      } else if (name === 'blue_send') {
        const to = String(args.to ?? '');
        data = await sendMessage({
          to,
          text: String(args.text ?? ''),
          service: (args.service as MessageService | undefined) ?? 'iMessage',
          policy: { allowlist: ctx.allowlist, dryRun: Boolean(args.dryRun), auditLogPath: ctx.auditLogPath },
        });
        if (typeof args.sessionId === 'string' && args.sessionId.trim()) {
          bindTextSession(to, args.sessionId.trim(), { path: ctx.sessionStatePath });
        }
      } else if (name === 'blue_ask') {
        const to = String(args.to ?? '');
        if (typeof args.sessionId === 'string' && args.sessionId.trim()) {
          bindTextSession(to, args.sessionId.trim(), { path: ctx.sessionStatePath });
        }
        data = await askAndWait(
          ctx,
          to,
          String(args.question ?? ''),
          typeof args.timeoutSecs === 'number' ? args.timeoutSecs : 60,
        );
      } else if (name === 'blue_voice_call') {
        data = await placeVoiceCall(String(args.to ?? ''), {
          owners: ctx.owners.length ? ctx.owners : ctx.allowlist,
          sessionId: typeof args.sessionId === 'string' ? args.sessionId : undefined,
          bin: ctx.voiceBin,
          auditLogPath: ctx.voiceAuditPath,
        });
      } else if (name === 'blue_voice_speak') {
        data = await speakToLoopback(String(args.text ?? ''), {
          device: typeof args.device === 'string' ? args.device : undefined,
          voice: typeof args.voice === 'string' ? args.voice : undefined,
        });
      } else if (name === 'blue_voice_log') {
        data = { activeCall: readActiveCall(), events: readJsonlTail(ctx.voiceAuditPath, typeof args.limit === 'number' ? args.limit : 20) };
      } else if (name === 'blue_iphone_doctor') {
        data = await iphone.doctor();
      } else if (name === 'blue_iphone_apps') {
        data = await iphone.act?.('apps', typeof args.type === 'string' ? { type: args.type } : {});
      } else if (name === 'blue_iphone_launch') {
        data = await iphone.act?.('launch', { bundle: String(args.bundle ?? '') });
      } else if (name === 'blue_iphone_snapshot') {
        const obs = await iphone.observe?.();
        data = (obs as Record<string, unknown>)?.snapshot ?? obs;
      } else if (name === 'blue_iphone_screenshot') {
        data = await iphone.act?.('screenshot', {
          out: typeof args.out === 'string' ? args.out : '/tmp/hand-ios-screen.png',
        });
      } else if (name === 'blue_session_state') {
        data = { ...loadSessionState(ctx.sessionStatePath), activeCall: readActiveCall(ctx.activeCallPath) };
      } else if (name === 'blue_audit_log') {
        const limit = typeof args.limit === 'number' ? args.limit : 30;
        const msgEvents = readJsonlTail(ctx.auditLogPath, limit).map((e) => ({ channel: 'imessage', ...e }));
        const voiceEvents = readJsonlTail(ctx.voiceAuditPath, limit).map((e) => ({ channel: 'voice', ...e }));
        data = { events: [...msgEvents, ...voiceEvents].slice(-limit) };
      } else {
        throw new Error(`Unknown tool: ${name}`);
      }

      return {
        jsonrpc: '2.0',
        id: req.id,
        result: { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] },
      };
    } catch (err) {
      return {
        jsonrpc: '2.0',
        id: req.id,
        result: { isError: true, content: [{ type: 'text', text: (err as Error).message }] },
      };
    }
  }

  if (req.id !== undefined) {
    return { jsonrpc: '2.0', id: req.id, error: { code: -32601, message: `Method not found: ${req.method}` } };
  }
  return null;
}

export function createMcpContext(overrides: Partial<McpContext> = {}): McpContext {
  const split = (v?: string) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return {
    dbPath: overrides.dbPath ?? process.env.BLUE_CHAT_DB ?? DEFAULT_CHAT_DB,
    allowlist: overrides.allowlist ?? split(process.env.BLUE_ALLOW ?? process.env.BLUE_OWNERS),
    owners: overrides.owners ?? split(process.env.BLUE_OWNERS ?? process.env.BLUE_ALLOW),
    auditLogPath: overrides.auditLogPath ?? process.env.BLUE_AUDIT_LOG,
    voiceAuditPath: overrides.voiceAuditPath ?? process.env.BLUE_VOICE_AUDIT,
    iosBin: overrides.iosBin ?? process.env.HAND_IOS_AX,
    voiceBin: overrides.voiceBin ?? process.env.BLUE_VOICE_AX,
    sessionStatePath: overrides.sessionStatePath ?? process.env.BLUE_SESSION_STATE,
    activeCallPath: overrides.activeCallPath ?? process.env.BLUE_ACTIVE_CALL,
  };
}

export async function runMcpServer(opts: Partial<McpContext> = {}): Promise<void> {
  const ctx = createMcpContext(opts);
  const rl = createInterface({ input: process.stdin, crlfDelay: Number.POSITIVE_INFINITY });
  for await (const line of rl) {
    if (!line.trim()) continue;
    let req: JsonRpcRequest;
    try {
      req = JSON.parse(line) as JsonRpcRequest;
    } catch {
      continue;
    }
    const res = await handleMcpRequest(req, ctx);
    if (res) process.stdout.write(`${JSON.stringify(res)}\n`);
  }
}

export function startMcpHttpServer(opts: {
  port?: number;
  host?: string;
  token?: string;
  ctx?: Partial<McpContext>;
} = {}) {
  const port = opts.port ?? Number(process.env.BLUE_MCP_PORT ?? '8787');
  const host = opts.host ?? process.env.BLUE_MCP_HOST ?? '127.0.0.1';
  const token = opts.token ?? process.env.BLUE_MCP_TOKEN;
  const ctx = createMcpContext(opts.ctx);

  const server = Bun.serve({
    hostname: host,
    port,
    async fetch(request) {
      const url = new URL(request.url);
      if (url.pathname === '/health') {
        return Response.json({
          ok: true,
          server: 'blue',
          version: '0.2.0',
          tools: BLUE_MCP_TOOLS.length,
          apps: BLUE_MCP_APPS.length,
        });
      }
      if (url.pathname !== '/mcp' && url.pathname !== '/') {
        return new Response('Not Found', { status: 404 });
      }
      if (token) {
        const auth = request.headers.get('authorization');
        if (auth !== `Bearer ${token}`) {
          return Response.json({ error: 'unauthorized' }, { status: 401 });
        }
      }
      if (request.method !== 'POST') {
        return new Response('Method Not Allowed', { status: 405, headers: { allow: 'POST' } });
      }
      let body: JsonRpcRequest;
      try {
        body = (await request.json()) as JsonRpcRequest;
      } catch {
        return Response.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, { status: 400 });
      }
      const res = await handleMcpRequest(body, ctx);
      if (!res) return new Response(null, { status: 202 });
      return Response.json(res);
    },
  });

  return server;
}
