import { createInterface } from 'node:readline';
import { DEFAULT_CHAT_DB, listChats, recentMessages, searchMessages } from './db.ts';
import { type MessageService, sendMessage } from './send.ts';

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

const TOOLS = [
  {
    name: 'blue_chats',
    description: 'List recent iMessage/SMS conversations from macOS Messages (read-only).',
    inputSchema: { type: 'object', properties: { limit: { type: 'number' } } },
  },
  {
    name: 'blue_recent',
    description: 'Read recent iMessage/SMS messages (read-only, OTP codes redacted by default).',
    inputSchema: {
      type: 'object',
      properties: { limit: { type: 'number' }, chat: { type: 'string' }, sinceRowId: { type: 'number' } },
    },
  },
  {
    name: 'blue_search',
    description: 'Search recent iMessage/SMS history including attributedBody messages.',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string' }, limit: { type: 'number' } },
      required: ['query'],
    },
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
      },
      required: ['to', 'text'],
    },
  },
];

function write(msg: Record<string, unknown>) {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`);
}

export async function runMcpServer(opts: { dbPath?: string } = {}): Promise<void> {
  const dbPath = opts.dbPath ?? process.env.BLUE_CHAT_DB ?? DEFAULT_CHAT_DB;
  const allowlist = (process.env.BLUE_ALLOW ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const auditLogPath = process.env.BLUE_AUDIT_LOG;

  const rl = createInterface({ input: process.stdin, crlfDelay: Number.POSITIVE_INFINITY });

  for await (const line of rl) {
    if (!line.trim()) continue;
    let req: JsonRpcRequest;
    try {
      req = JSON.parse(line) as JsonRpcRequest;
    } catch {
      continue;
    }

    if (req.method === 'initialize') {
      write({
        id: req.id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'blue', version: '0.1.0' },
        },
      });
      continue;
    }

    if (req.method === 'tools/list') {
      write({ id: req.id, result: { tools: TOOLS } });
      continue;
    }

    if (req.method === 'tools/call') {
      const name = String(req.params?.name ?? '');
      const args = (req.params?.arguments ?? {}) as Record<string, unknown>;
      try {
        let data: unknown;
        if (name === 'blue_chats') {
          data = listChats({ dbPath, limit: typeof args.limit === 'number' ? args.limit : undefined });
        } else if (name === 'blue_recent') {
          data = recentMessages({
            dbPath,
            limit: typeof args.limit === 'number' ? args.limit : undefined,
            chat: typeof args.chat === 'string' ? args.chat : undefined,
            sinceRowId: typeof args.sinceRowId === 'number' ? args.sinceRowId : undefined,
          });
        } else if (name === 'blue_search') {
          data = searchMessages({
            dbPath,
            query: String(args.query ?? ''),
            limit: typeof args.limit === 'number' ? args.limit : undefined,
          });
        } else if (name === 'blue_send') {
          data = await sendMessage({
            to: String(args.to ?? ''),
            text: String(args.text ?? ''),
            service: (args.service as MessageService | undefined) ?? 'iMessage',
            policy: { allowlist, dryRun: Boolean(args.dryRun), auditLogPath },
          });
        } else {
          throw new Error(`Unknown tool: ${name}`);
        }
        write({ id: req.id, result: { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] } });
      } catch (err) {
        write({
          id: req.id,
          result: { isError: true, content: [{ type: 'text', text: (err as Error).message }] },
        });
      }
      continue;
    }

    if (req.id !== undefined) {
      write({ id: req.id, error: { code: -32601, message: `Method not found: ${req.method}` } });
    }
  }
}
