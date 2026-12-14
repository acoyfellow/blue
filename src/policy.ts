import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export interface BluePolicy {
  /**
   * Default-deny recipient allowlist (phone numbers or Apple ID emails).
   * Empty array => no outbound sends permitted.
   */
  readonly allowlist: readonly string[];
  /** When true, never invokes osascript; returns a simulated receipt. */
  readonly dryRun?: boolean;
  /** Redact 2FA / OTP verification codes before text reaches a model (default true). */
  readonly redactOtp?: boolean;
  /** Optional path to append JSONL audit receipts for every send attempt. */
  readonly auditLogPath?: string;
}

export function normalizeHandle(handle: string): string {
  const trimmed = handle.trim().toLowerCase();
  if (trimmed.includes('@')) return trimmed;
  const digits = trimmed.replace(/[^\d+]/g, '');
  if (digits.startsWith('+')) return digits;
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  return digits;
}

export function isAllowedRecipient(recipient: string, allowlist: readonly string[]): boolean {
  const target = normalizeHandle(recipient);
  if (!target) return false;
  return allowlist.some((entry) => normalizeHandle(entry) === target);
}

export function assertAllowedRecipient(recipient: string, policy: BluePolicy): void {
  if (!isAllowedRecipient(recipient, policy.allowlist)) {
    throw new Error(
      `POLICY_DENIED: recipient "${recipient}" is not in the blue allowlist (${policy.allowlist.length} allowed)`,
    );
  }
}

const OTP_CONTEXT = /\b(code|otp|verification|verify|passcode|pin|2fa|two-factor|one-time|security|login|sign[- ]?in)\b/i;

/**
 * Redacts 4-8 digit verification codes when the message looks like a 2FA/OTP text.
 * Leaves ordinary numbers (dates, prices, addresses) untouched.
 */
export function redactOtp(text: string): string {
  if (!OTP_CONTEXT.test(text)) return text;
  return text.replace(/\b\d{4,8}\b/g, '[REDACTED_OTP]');
}

export function appendAudit(path: string | undefined, record: Record<string, unknown>): void {
  if (!path) return;
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, `${JSON.stringify({ ts: new Date().toISOString(), ...record })}\n`, 'utf8');
}
