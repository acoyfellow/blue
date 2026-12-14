#!/usr/bin/env bun
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { createBrainFromEnv, renderLaunchdPlist, startAgent } from './agent.ts';
import { iosUsbAdapter, placeVoiceCall, speakToLoopback } from './fleet.ts';
import { runVoiceLoop } from './voice-loop.ts';
import { DEFAULT_CHAT_DB, listChats, openChatDb, recentMessages, searchMessages } from './db.ts';
import { runMcpServer, startMcpHttpServer } from './mcp.ts';
import { type MessageService, sendMessage } from './send.ts';

function flagValue(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

function splitEnvList(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0] ?? 'doctor';
  const dbPath = flagValue(args, '--db') ?? process.env.BLUE_CHAT_DB ?? DEFAULT_CHAT_DB;

  if (cmd === 'doctor') {
    const exists = existsSync(dbPath);
    let readable = false;
    let count = 0;
    let error: string | undefined;
    if (exists) {
      try {
        const db = openChatDb(dbPath);
        count = db.query<{ c: number }, []>('SELECT count(*) AS c FROM message').get()?.c ?? 0;
        db.close();
        readable = true;
      } catch (err) {
        error = (err as Error).message;
      }
    }
    console.log(
      JSON.stringify(
        {
          ok: exists && readable,
          platform: process.platform,
          dbPath,
          exists,
          readable,
          messages: count,
          ...(error ? { error, fix: 'Grant Full Disk Access to your terminal in System Settings > Privacy & Security > Full Disk Access.' } : {}),
        },
        null,
        2,
      ),
    );
    process.exit(exists && readable ? 0 : 1);
  }

  if (cmd === 'chats') {
    const limit = Number(flagValue(args, '--limit') ?? 20);
    console.log(JSON.stringify(listChats({ dbPath, limit }), null, 2));
    return;
  }

  if (cmd === 'recent') {
    const limit = Number(flagValue(args, '--limit') ?? 20);
    const chat = flagValue(args, '--chat');
    console.log(JSON.stringify(recentMessages({ dbPath, limit, chat }), null, 2));
    return;
  }

  if (cmd === 'search') {
    const query = args[1] ?? '';
    const limit = Number(flagValue(args, '--limit') ?? 20);
    console.log(JSON.stringify(searchMessages({ dbPath, query, limit }), null, 2));
    return;
  }

  if (cmd === 'send') {
    const to = args[1];
    const text = args[2];
    if (!to || !text) {
      console.error('Usage: blue send <recipient> <text> [--allow <handle>] [--chat <guid>] [--service iMessage|SMS] [--dry-run]');
      process.exit(2);
    }
    const envAllow = splitEnvList(process.env.BLUE_ALLOW);
    const cliAllow = flagValue(args, '--allow');
    const allowlist = cliAllow ? [...envAllow, cliAllow] : envAllow;
    const chatGuid = flagValue(args, '--chat');
    const service = (flagValue(args, '--service') as MessageService | undefined) ?? 'iMessage';
    const dryRun = args.includes('--dry-run');
    const receipt = await sendMessage({
      to,
      text,
      chatGuid,
      service,
      policy: { allowlist, dryRun, auditLogPath: process.env.BLUE_AUDIT_LOG },
    });
    console.log(JSON.stringify(receipt, null, 2));
    return;
  }

  if (cmd === 'agent') {
    const name = flagValue(args, '--name') ?? process.env.BLUE_AGENT_NAME ?? 'blue';
    const owners = splitEnvList(flagValue(args, '--owners') ?? process.env.BLUE_OWNERS ?? process.env.BLUE_ALLOW);
    const peers = splitEnvList(flagValue(args, '--peers') ?? process.env.BLUE_PEERS);
    const maxAgentHops = Number(flagValue(args, '--max-hops') ?? process.env.BLUE_MAX_HOPS ?? 3);
    const dryRun = args.includes('--dry-run');
    if (owners.length === 0) {
      console.error('Set BLUE_OWNERS (or --owners) to your phone number/Apple ID so blue agent fails closed.');
      process.exit(2);
    }
    const allowlist = [...owners, ...peers];
    console.error(`[blue:${name}] watching ${dbPath} | owners=${owners.join(',')} | peers=${peers.join(',') || 'none'} | maxHops=${maxAgentHops}`);
    startAgent({
      name,
      dbPath,
      owners,
      peers,
      maxAgentHops,
      policy: { allowlist, dryRun, auditLogPath: process.env.BLUE_AUDIT_LOG },
      brain: createBrainFromEnv(name),
      onReply: (msg, receipt) => console.error(`[blue:${name}] replied to ${msg.handle} -> ${receipt.detail}`),
      onSkip: (msg, reason) => console.error(`[blue:${name}] skipped row ${msg.rowId} (${reason})`),
    });
    await new Promise(() => {});
  }

  if (cmd === 'plist') {
    const agentName = flagValue(args, '--name') ?? 'air';
    const owners = splitEnvList(flagValue(args, '--owners') ?? process.env.BLUE_OWNERS ?? '+12152601407');
    const peers = splitEnvList(flagValue(args, '--peers') ?? process.env.BLUE_PEERS);
    console.log(
      renderLaunchdPlist({
        agentName,
        cliPath: resolve(import.meta.dir, 'cli.ts'),
        owners,
        peers,
        auditLogPath: join(homedir(), '.config', 'blue', `audit-${agentName}.jsonl`),
      }),
    );
    return;
  }

  if (cmd === 'fleet') {
    const sub = args[1] ?? 'doctor';
    const iphone = iosUsbAdapter({ udid: flagValue(args, '--udid') });
    if (sub === 'doctor') {
      console.log(JSON.stringify(await iphone.doctor(), null, 2));
      return;
    }
    if (sub === 'observe') {
      console.log(JSON.stringify(await iphone.observe?.(), null, 2));
      return;
    }
    if (sub === 'launch' && args[2]) {
      console.log(JSON.stringify(await iphone.act?.('launch', { bundle: args[2] }), null, 2));
      return;
    }
    if (sub === 'screenshot') {
      console.log(JSON.stringify(await iphone.act?.('screenshot', { out: flagValue(args, '--out') ?? '/tmp/hand-ios-screen.png' }), null, 2));
      return;
    }
    console.error('Usage: blue fleet <doctor|observe|screenshot|launch <bundle>>');
    process.exit(2);
  }

  if (cmd === 'voice') {
    const sub = args[1] ?? 'status';
    if (sub === 'call' && args[2]) {
      const owners = splitEnvList(flagValue(args, '--owners') ?? process.env.BLUE_OWNERS ?? process.env.BLUE_ALLOW);
      console.log(JSON.stringify(await placeVoiceCall(args[2], { owners, auditLogPath: process.env.BLUE_VOICE_AUDIT }), null, 2));
      return;
    }
    if (sub === 'speak' && args[2]) {
      console.log(JSON.stringify(await speakToLoopback(args[2], { device: flagValue(args, '--device') }), null, 2));
      return;
    }
    if (sub === 'loop') {
      await runVoiceLoop({
        voiceUrl: flagValue(args, '--url') ?? process.env.BLUE_VOICE_URL,
        voiceToken: process.env.BLUE_VOICE_TOKEN,
        parrot: args.includes('--parrot'),
        device: flagValue(args, '--device') ?? process.env.BLUE_AUDIO_DEVICE,
        auditLogPath: process.env.BLUE_VOICE_AUDIT,
      });
      return;
    }
    console.error('Usage: blue voice <call <handle> | speak <text> | loop [--url <url>] [--parrot]>');
    process.exit(2);
  }

  if (cmd === 'mcp') {
    if (args.includes('--http')) {
      const port = Number(flagValue(args, '--port') ?? process.env.BLUE_MCP_PORT ?? '8787');
      const host = flagValue(args, '--host') ?? process.env.BLUE_MCP_HOST ?? '127.0.0.1';
      const srv = startMcpHttpServer({ port, host, ctx: { dbPath } });
      console.error(`[blue:mcp] Streamable HTTP listening on http://${srv.hostname}:${srv.port}/mcp`);
      return;
    }
    await runMcpServer({ dbPath });
    return;
  }

  console.error(`Unknown command: ${cmd}. Try: doctor, chats, recent, search, send, agent, plist, mcp`);
  process.exit(2);
}

if (import.meta.main) {
  main().catch((err) => {
    console.error((err as Error).message);
    process.exit(1);
  });
}
