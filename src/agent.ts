import { recordTextSessionActivity, resolveIncomingTextRoute } from './routing.ts';
import { type BlueMessage, watchMessages } from './db.ts';
import { type BluePolicy, isAllowedRecipient, normalizeHandle } from './policy.ts';
import { type SendReceipt, sendMessage } from './send.ts';

export type BrainFn = (msg: BlueMessage) => Promise<string | null> | string | null;

export interface AgentOptions {
  /** Short name of this agent (e.g. "air" or "imac"), used for @mentions in group chats. */
  readonly name: string;
  /** Policy governing outbound sends (allowlist, dryRun, auditLogPath). */
  readonly policy: BluePolicy;
  /** Human owner handles (e.g. ["+12152601407"]). Resets the agent-to-agent hop counter. */
  readonly owners: readonly string[];
  /** Optional sibling agent handles allowed to talk in 2-agent / 3-way threads. */
  readonly peers?: readonly string[];
  /** Max consecutive agent-to-agent replies without a human message (default 3). */
  readonly maxAgentHops?: number;
  /** In group chats, only reply when mentioned (@name or @all) unless false (default true). */
  readonly requireMentionInGroups?: boolean;
  /** Optional prefix stripped/required in 1:1 chats. */
  readonly prefix?: string;
  readonly dbPath?: string;
  readonly intervalMs?: number;
  readonly sinceRowId?: number;
  readonly brain: BrainFn;
  readonly onReply?: (msg: BlueMessage, receipt: SendReceipt) => void;
  readonly onSkip?: (msg: BlueMessage, reason: string) => void;
}

export function isGroupChat(chatIdentifier: string): boolean {
  return chatIdentifier.startsWith('chat');
}

export function isMentioned(text: string, agentName: string): boolean {
  const escaped = agentName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|\\s)@(${escaped}|all)\\b`, 'i').test(text);
}

/**
 * Pure decision function for whether an incoming message should be answered by
 * this agent, enforcing fail-closed sender allowlisting, group @mentions, and
 * agent-to-agent hop budgets so two agents can never infinite-loop.
 */
export function evaluateIncoming(
  msg: BlueMessage,
  opts: Pick<AgentOptions, 'name' | 'owners' | 'peers' | 'maxAgentHops' | 'requireMentionInGroups' | 'prefix'>,
  hopCount: number,
): { allow: true; nextHopCount: number; prompt: string } | { allow: false; nextHopCount: number; reason: string } {
  if (msg.isFromMe) {
    return { allow: false, nextHopCount: hopCount, reason: 'from_self' };
  }

  const isOwner = isAllowedRecipient(msg.handle, opts.owners);
  const isPeer = Boolean(opts.peers?.length && isAllowedRecipient(msg.handle, opts.peers));

  if (!isOwner && !isPeer) {
    return { allow: false, nextHopCount: hopCount, reason: 'sender_not_allowed' };
  }

  const maxHops = opts.maxAgentHops ?? 3;
  const nextHopCount = isOwner ? 0 : hopCount + 1;
  if (isPeer && nextHopCount > maxHops) {
    return { allow: false, nextHopCount: hopCount, reason: `max_agent_hops_exceeded (${maxHops})` };
  }

  const group = isGroupChat(msg.chatIdentifier);
  if (group && (opts.requireMentionInGroups ?? true) && !isMentioned(msg.text, opts.name)) {
    return { allow: false, nextHopCount, reason: 'not_mentioned_in_group' };
  }

  let prompt = msg.text.trim();
  if (opts.prefix && !group) {
    if (!prompt.toLowerCase().startsWith(opts.prefix.toLowerCase())) {
      return { allow: false, nextHopCount, reason: 'missing_prefix' };
    }
    prompt = prompt.slice(opts.prefix.length).trim();
  }

  return { allow: true, nextHopCount, prompt };
}

export function startAgent(opts: AgentOptions): { stop: () => void } {
  const hopsByChat = new Map<string, number>();
  const trustedSenders = new Set([...opts.owners, ...(opts.peers ?? [])].map(normalizeHandle));

  return watchMessages({
    dbPath: opts.dbPath,
    intervalMs: opts.intervalMs,
    sinceRowId: opts.sinceRowId,
    redactOtp: opts.policy.redactOtp ?? true,
    onMessage: async (msg) => {
      if (!trustedSenders.has(normalizeHandle(msg.handle))) {
        opts.onSkip?.(msg, 'sender_not_allowed');
        return;
      }

      const currentHops = hopsByChat.get(msg.chatIdentifier) ?? 0;
      const decision = evaluateIncoming(msg, opts, currentHops);
      hopsByChat.set(msg.chatIdentifier, decision.nextHopCount);

      if (!decision.allow) {
        opts.onSkip?.(msg, decision.reason);
        return;
      }

      const reply = await opts.brain({ ...msg, text: decision.prompt });
      if (!reply || !reply.trim()) {
        opts.onSkip?.(msg, 'empty_reply');
        return;
      }

      const group = isGroupChat(msg.chatIdentifier);
      const chatGuid = group ? `iMessage;+;${msg.chatIdentifier}` : undefined;
      const receipt = await sendMessage({
        to: msg.handle,
        text: reply.trim(),
        chatGuid,
        service: msg.service === 'SMS' ? 'SMS' : 'iMessage',
        policy: opts.policy,
      });
      opts.onReply?.(msg, receipt);
    },
  });
}

export function renderLaunchdPlist(opts: {
  label?: string;
  agentName: string;
  bunPath?: string;
  cliPath: string;
  owners: readonly string[];
  peers?: readonly string[];
  auditLogPath: string;
}): string {
  const label = opts.label ?? `dev.acoyfellow.blue.${opts.agentName}`;
  const bunPath = opts.bunPath ?? process.execPath;
  const allow = [...opts.owners, ...(opts.peers ?? [])].join(',');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${label}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${bunPath}</string>
    <string>${opts.cliPath}</string>
    <string>agent</string>
    <string>--name</string>
    <string>${opts.agentName}</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>BLUE_ALLOW</key>
    <string>${allow}</string>
    <key>BLUE_OWNERS</key>
    <string>${opts.owners.join(',')}</string>
    <key>BLUE_PEERS</key>
    <string>${(opts.peers ?? []).join(',')}</string>
    <key>BLUE_AUDIT_LOG</key>
    <string>${opts.auditLogPath}</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
</dict>
</plist>
`;
}

/**
 * Brain-agnostic hook so any external brain (HTTP webhook or local CLI command)
 * can be plugged in via env vars without coupling `blue` to a specific LLM host.
 *
 * - BLUE_BRAIN_URL: POST JSON { agent, from, chatIdentifier, isGroup, text, timestamp }
 *                   expecting JSON { reply: string | null }.
 * - BLUE_BRAIN_CMD: spawns a command, writes message JSON to stdin, reads reply from stdout.
 * - Default: echo brain (`[<name>] heard: <text>`).
 */
export function createBrainFromEnv(agentName: string, env: Record<string, string | undefined> = process.env): BrainFn {
  const url = env.BLUE_BRAIN_URL?.trim();
  if (url) {
    return async (msg) => {
      const route = resolveIncomingTextRoute(msg.handle, msg.text, { path: env.BLUE_SESSION_STATE });
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(env.BLUE_BRAIN_TOKEN ? { authorization: `Bearer ${env.BLUE_BRAIN_TOKEN}` } : {}),
        },
        body: JSON.stringify({
          agent: agentName,
          from: msg.handle,
          chatIdentifier: msg.chatIdentifier,
          isGroup: isGroupChat(msg.chatIdentifier),
          text: route.cleanedText,
          sessionId: route.sessionId,
          sessionReason: route.reason,
          timestamp: msg.timestamp,
        }),
      });
      if (!res.ok) throw new Error(`BRAIN_HTTP_${res.status}`);
      const data = (await res.json()) as { reply?: string | null; sessionId?: string | null };
      recordTextSessionActivity(msg.handle, data.sessionId ?? route.sessionId, { path: env.BLUE_SESSION_STATE });
      return data.reply ?? null;
    };
  }

  const cmd = env.BLUE_BRAIN_CMD?.trim();
  if (cmd) {
    return async (msg) => {
      const proc = Bun.spawn(['/bin/sh', '-lc', cmd], {
        stdin: 'pipe',
        stdout: 'pipe',
        stderr: 'pipe',
      });
      proc.stdin.write(JSON.stringify({ agent: agentName, ...msg }));
      proc.stdin.end();
      const out = await new Response(proc.stdout).text();
      await proc.exited;
      return out.trim() || null;
    };
  }

  return (msg) => `[${agentName}] heard: ${msg.text}`;
}
