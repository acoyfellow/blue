import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

export type FleetDeviceKind = 'ios-usb' | 'macos' | 'adb' | 'ssh' | 'ble-hid';

export interface FleetNodeStatus {
  readonly id: string;
  readonly kind: FleetDeviceKind;
  readonly online: boolean;
  readonly detail: Record<string, unknown>;
}

export interface FleetAdapter {
  readonly id: string;
  readonly kind: FleetDeviceKind;
  doctor(): Promise<FleetNodeStatus>;
  observe?(): Promise<Record<string, unknown>>;
  act?(action: string, args?: Record<string, string>): Promise<Record<string, unknown>>;
}

export function defaultIosHelperPath(): string {
  return process.env.HAND_IOS_AX ?? join(homedir(), 'hand-ios-ax', 'target', 'release', 'hand-ios-ax');
}

export function defaultVoiceHelperPath(): string {
  return process.env.BLUE_VOICE_AX ?? join(homedir(), 'blue', 'native', 'blue-voice-ax');
}

async function runJson(bin: string, args: string[], env?: NodeJS.ProcessEnv, timeout = 30_000): Promise<Record<string, unknown>> {
  const { stdout } = await run(bin, args, { env: { ...process.env, ...env }, timeout });
  return JSON.parse(stdout) as Record<string, unknown>;
}

/**
 * Tethered USB iPhone fleet adapter backed by pure-Rust `hand-ios-ax`
 * (usbmuxd + lockdownd + userspace RSD/DVT + axAuditDaemon).
 */
export function iosUsbAdapter(opts: { id?: string; udid?: string; bin?: string } = {}): FleetAdapter {
  const bin = opts.bin ?? defaultIosHelperPath();
  const udidArgs = opts.udid ? ['--udid', opts.udid] : [];
  const id = opts.id ?? (opts.udid ? `iphone:${opts.udid.slice(0, 8)}` : 'iphone-usb');

  return {
    id,
    kind: 'ios-usb',
    async doctor() {
      if (!existsSync(bin)) {
        return { id, kind: 'ios-usb', online: false, detail: { error: `helper not found at ${bin}` } };
      }
      try {
        const res = await runJson(bin, ['doctor', ...udidArgs]);
        return { id, kind: 'ios-usb', online: Boolean(res.ok), detail: res };
      } catch (err) {
        return { id, kind: 'ios-usb', online: false, detail: { error: (err as Error).message } };
      }
    },
    async observe() {
      const [doctor, snapshot] = await Promise.all([
        runJson(bin, ['doctor', ...udidArgs]),
        runJson(bin, ['snapshot', '--limit', '25', ...udidArgs]).catch((err) => ({ ok: false, error: (err as Error).message })),
      ]);
      return { doctor, snapshot };
    },
    async act(action, args = {}) {
      if (action === 'launch' && args.bundle) {
        return runJson(bin, ['launch', args.bundle, ...udidArgs]);
      }
      if (action === 'screenshot') {
        const out = args.out ?? '/tmp/hand-ios-screen.png';
        return runJson(bin, ['screenshot', '--out', out, ...udidArgs]);
      }
      if (action === 'apps') {
        const typeArgs = args.type ? ['--type', args.type] : [];
        return runJson(bin, ['apps', ...typeArgs, ...udidArgs]);
      }
      if (action === 'press' && args.label) {
        return runJson(bin, ['press', args.label, ...udidArgs]);
      }
      throw new Error(`UNSUPPORTED_ACTION: ios-usb does not support '${action}'`);
    },
  };
}

/**
 * Speak text into the Blue Voice Loopback virtual mic (or default output)
 * using macOS native `say` (zero external TTS dependencies).
 */
export async function speakToLoopback(
  text: string,
  opts: { device?: string; voice?: string; playBin?: string } = {},
): Promise<{ ok: boolean; device: string }> {
  const device = opts.device ?? process.env.BLUE_AUDIO_DEVICE ?? 'Blue Voice Loopback';
  const playBin = opts.playBin ?? process.env.BLUE_AUDIO_PLAY ?? join(import.meta.dir, '..', 'native', 'blue-audio-play');
  if (existsSync(playBin)) {
    const tmp = `/tmp/blue-speak-${Date.now()}.aiff`;
    const sayArgs = [...(opts.voice ? ['-v', opts.voice] : []), '-o', tmp, text];
    await run('say', sayArgs, { timeout: 30_000 });
    await run(playBin, [device, tmp], { timeout: 60_000 });
    return { ok: true, device };
  }
  const args = ['-a', device];
  if (opts.voice) args.push('-v', opts.voice);
  args.push(text);
  await run('say', args, { timeout: 30_000 });
  return { ok: true, device };
}

export async function placeVoiceCall(target: string, opts: { owners: readonly string[]; sessionId?: string; bin?: string; auditLogPath?: string; activeCallPath?: string }): Promise<Record<string, unknown>> {
  const bin = opts.bin ?? defaultVoiceHelperPath();
  if (!existsSync(bin)) {
    throw new Error(`VOICE_HELPER_MISSING: compile ${bin} with swiftc first`);
  }
  const argv = ['call', target, ...(opts.sessionId ? ['--session', opts.sessionId] : [])];
  const { stdout } = await run(bin, argv, {
    env: {
      ...process.env,
      BLUE_OWNERS: opts.owners.join(','),
      ...(opts.auditLogPath ? { BLUE_VOICE_AUDIT: opts.auditLogPath } : {}),
      ...(opts.activeCallPath ? { BLUE_ACTIVE_CALL: opts.activeCallPath } : {}),
    },
    timeout: 15_000,
  });
  const lines = stdout.trim().split('\n').filter(Boolean);
  return JSON.parse(lines[lines.length - 1] ?? '{"ok":true}') as Record<string, unknown>;
}

export function readActiveCall(path = process.env.BLUE_ACTIVE_CALL ?? join(homedir(), '.config', 'blue', 'active-call.json')): Record<string, unknown> | null {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
}
