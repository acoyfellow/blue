import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { normalizeHandle } from './policy.ts';

export const DEFAULT_SESSION_STATE_PATH = join(homedir(), '.config', 'blue', 'session-state.json');
export const DEFAULT_IDLE_WINDOW_MS = 2 * 60 * 60 * 1000; // 2 hours

export interface TextSessionBinding {
  sessionId: string | null;
  startedAt: string;
  lastActivityAt: string;
  boundBy: 'auto' | 'explicit';
  label?: string;
}

export interface CallSessionBinding {
  callId: string;
  direction: 'inbound' | 'outbound';
  peer: string;
  sessionId: string | null;
  state: 'ringing' | 'connected' | 'ended';
  startedAt: string;
  updatedAt: string;
}

export interface SessionState {
  textSessions: Record<string, TextSessionBinding>;
  activeCall: CallSessionBinding | null;
}

export type RouteReason = 'new_command' | 'idle_rollover' | 'fresh' | 'continuing' | 'thread_bound';

export interface ResolvedTextRoute {
  sessionId: string | null;
  reason: RouteReason;
  cleanedText: string;
}

export function loadSessionState(path = process.env.BLUE_SESSION_STATE ?? DEFAULT_SESSION_STATE_PATH): SessionState {
  if (!existsSync(path)) return { textSessions: {}, activeCall: null };
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as Partial<SessionState>;
    return {
      textSessions: parsed.textSessions ?? {},
      activeCall: parsed.activeCall ?? null,
    };
  } catch {
    return { textSessions: {}, activeCall: null };
  }
}

export function saveSessionState(state: SessionState, path = process.env.BLUE_SESSION_STATE ?? DEFAULT_SESSION_STATE_PATH): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
}

/**
 * Bind an existing conversation `sessionId` to a handle (e.g. when a thread calls
 * `blue_send({ to, text, sessionId })` — "text me"). The user's next blue-bubble
 * reply will route straight back into that exact thread.
 */
export function bindTextSession(
  handle: string,
  sessionId: string,
  opts: { path?: string; label?: string; now?: number } = {},
): TextSessionBinding {
  const path = opts.path ?? process.env.BLUE_SESSION_STATE ?? DEFAULT_SESSION_STATE_PATH;
  const state = loadSessionState(path);
  const key = normalizeHandle(handle);
  const iso = new Date(opts.now ?? Date.now()).toISOString();
  const binding: TextSessionBinding = {
    sessionId,
    startedAt: iso,
    lastActivityAt: iso,
    boundBy: 'explicit',
    ...(opts.label ? { label: opts.label } : {}),
  };
  state.textSessions[key] = binding;
  saveSessionState(state, path);
  return binding;
}

/**
 * Resolve which conversation `sessionId` an incoming blue bubble should route to.
 * - `/new ...` always starts a fresh thread (`sessionId: null`).
 * - Idle gap > `idleWindowMs` (default 2h) automatically rolls over to a fresh thread.
 * - Otherwise continues the active or explicitly thread-bound session.
 */
export function resolveIncomingTextRoute(
  handle: string,
  text: string,
  opts: { path?: string; idleWindowMs?: number; now?: number } = {},
): ResolvedTextRoute {
  const path = opts.path ?? process.env.BLUE_SESSION_STATE ?? DEFAULT_SESSION_STATE_PATH;
  const idleWindowMs =
    opts.idleWindowMs ??
    (process.env.BLUE_SESSION_IDLE_MINS ? Number(process.env.BLUE_SESSION_IDLE_MINS) * 60_000 : DEFAULT_IDLE_WINDOW_MS);
  const now = opts.now ?? Date.now();
  const trimmed = text.trim();

  if (/^\/new(\s|$)/i.test(trimmed)) {
    const cleaned = trimmed.replace(/^\/new\s*/i, '').trim() || 'hello';
    const state = loadSessionState(path);
    delete state.textSessions[normalizeHandle(handle)];
    saveSessionState(state, path);
    return { sessionId: null, reason: 'new_command', cleanedText: cleaned };
  }

  const state = loadSessionState(path);
  const key = normalizeHandle(handle);
  const existing = state.textSessions[key];
  if (!existing || !existing.sessionId) {
    return { sessionId: null, reason: 'fresh', cleanedText: trimmed };
  }

  const elapsed = now - Date.parse(existing.lastActivityAt);
  if (Number.isFinite(elapsed) && elapsed > idleWindowMs) {
    delete state.textSessions[key];
    saveSessionState(state, path);
    return { sessionId: null, reason: 'idle_rollover', cleanedText: trimmed };
  }

  return {
    sessionId: existing.sessionId,
    reason: existing.boundBy === 'explicit' ? 'thread_bound' : 'continuing',
    cleanedText: trimmed,
  };
}

/**
 * Record activity on a handle's text session after the brain responds
 * (storing any newly created `sessionId` returned by the brain).
 */
export function recordTextSessionActivity(
  handle: string,
  sessionId: string | null,
  opts: { path?: string; now?: number } = {},
): void {
  if (!sessionId) return;
  const path = opts.path ?? process.env.BLUE_SESSION_STATE ?? DEFAULT_SESSION_STATE_PATH;
  const state = loadSessionState(path);
  const key = normalizeHandle(handle);
  const iso = new Date(opts.now ?? Date.now()).toISOString();
  const prev = state.textSessions[key];
  state.textSessions[key] = {
    sessionId,
    startedAt: prev?.sessionId === sessionId ? prev.startedAt : iso,
    lastActivityAt: iso,
    boundBy: prev?.sessionId === sessionId ? prev.boundBy : 'auto',
    ...(prev?.label ? { label: prev.label } : {}),
  };
  saveSessionState(state, path);
}
