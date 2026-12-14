import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { appendAudit, assertAllowedRecipient, type BluePolicy } from './policy.ts';

const run = promisify(execFile);

export type MessageService = 'iMessage' | 'SMS';

export interface SendReceipt {
  readonly ok: boolean;
  readonly dryRun: boolean;
  readonly recipient: string;
  readonly chatGuid?: string;
  readonly service: MessageService;
  readonly detail: string;
  readonly timestamp: string;
}

/**
 * Injection-safe AppleScript for 1:1 messages: recipient, body, and service
 * are passed strictly as argv parameters, never interpolated into script source.
 */
const SEND_DIRECT_APPLESCRIPT = `
on run argv
  set targetRecipient to item 1 of argv
  set messageBody to item 2 of argv
  set serviceName to item 3 of argv
  tell application "Messages"
    set targetService to 1st account whose service type = iMessage
    if serviceName is "SMS" then
      set targetService to 1st account whose service type = SMS
    end if
    set targetBuddy to participant targetRecipient of targetService
    send messageBody to targetBuddy
  end tell
end run
`;

/**
 * Injection-safe AppleScript for group chats: targets an existing chat by its
 * chat.db `guid` (e.g. "iMessage;+;chat886511648930193441").
 */
const SEND_GROUP_APPLESCRIPT = `
on run argv
  set targetChatGuid to item 1 of argv
  set messageBody to item 2 of argv
  tell application "Messages"
    set targetChat to chat id targetChatGuid
    send messageBody to targetChat
  end tell
end run
`;

export async function sendMessage(opts: {
  to: string;
  text: string;
  /** Optional chat.db guid for replying into a 3-way / group iMessage thread. */
  chatGuid?: string;
  service?: MessageService;
  policy: BluePolicy;
}): Promise<SendReceipt> {
  const service: MessageService = opts.service ?? 'iMessage';
  const timestamp = new Date().toISOString();

  assertAllowedRecipient(opts.to, opts.policy);

  if (!opts.text.trim()) {
    throw new Error('INVALID_MESSAGE: cannot send an empty message');
  }

  const targetDesc = opts.chatGuid ? `group ${opts.chatGuid} (for ${opts.to})` : `${service} to ${opts.to}`;

  if (opts.policy.dryRun) {
    const receipt: SendReceipt = {
      ok: true,
      dryRun: true,
      recipient: opts.to,
      ...(opts.chatGuid ? { chatGuid: opts.chatGuid } : {}),
      service,
      detail: `dry-run: would send ${opts.text.length} chars via ${targetDesc}`,
      timestamp,
    };
    appendAudit(opts.policy.auditLogPath, { action: 'send', ...receipt });
    return receipt;
  }

  if (process.platform !== 'darwin') {
    throw new Error('UNSUPPORTED_PLATFORM: sending via Messages.app requires macOS');
  }

  if (opts.chatGuid) {
    await run('osascript', ['-e', SEND_GROUP_APPLESCRIPT, opts.chatGuid, opts.text], { timeout: 15_000 });
  } else {
    await run('osascript', ['-e', SEND_DIRECT_APPLESCRIPT, opts.to, opts.text, service], { timeout: 15_000 });
  }

  const receipt: SendReceipt = {
    ok: true,
    dryRun: false,
    recipient: opts.to,
    ...(opts.chatGuid ? { chatGuid: opts.chatGuid } : {}),
    service,
    detail: `sent ${opts.text.length} chars via ${targetDesc}`,
    timestamp,
  };
  appendAudit(opts.policy.auditLogPath, { action: 'send', ...receipt });
  return receipt;
}
