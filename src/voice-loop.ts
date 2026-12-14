import { spawn, type ChildProcess } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { readActiveCall } from './fleet.ts';

export interface VoiceLoopOptions {
  voiceUrl?: string;
  voiceToken?: string;
  parrot?: boolean;
  device?: string;
  tapBin?: string;
  playBin?: string;
  auditLogPath?: string;
  activeCallPath?: string;
  tapDir?: string;
  vadSilenceMs?: number;
  vadRms?: number;
}

export interface VoiceTurnReceipt {
  event: 'voice_turn';
  ts: string;
  callId: string | null;
  sessionId: string | null;
  peer: string | null;
  mode: 'worker' | 'parrot';
  utteranceMs: number;
  roundTripMs: number;
  playMs: number;
  sttMs?: number;
  llmMs?: number;
  ttsMs?: number;
  transcript?: string;
  reply?: string;
}

function appendAudit(path: string | undefined, entry: Record<string, unknown>): void {
  if (!path) return;
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, `${JSON.stringify(entry)}\n`, 'utf8');
}

export async function processVoiceUtterance(
  wavPath: string,
  utteranceMs: number,
  opts: VoiceLoopOptions & {
    playAudio?: (filePath: string) => Promise<void>;
  } = {},
): Promise<VoiceTurnReceipt> {
  const active = readActiveCall(opts.activeCallPath);
  const callId = typeof active?.callId === 'string' ? active.callId : null;
  const sessionId = typeof active?.sessionId === 'string' ? active.sessionId : null;
  const peer = typeof active?.peer === 'string' ? active.peer : null;
  const device = opts.device ?? process.env.BLUE_AUDIO_DEVICE ?? 'Blue Voice Loopback';
  const playBin = opts.playBin ?? process.env.BLUE_AUDIO_PLAY ?? join(import.meta.dir, '..', 'native', 'blue-audio-play');

  const playFn =
    opts.playAudio ??
    (async (filePath: string) => {
      await new Promise<void>((resolve, reject) => {
        const p = spawn(playBin, [device, filePath], { stdio: 'ignore' });
        p.on('error', reject);
        p.on('close', () => resolve());
      });
    });

  const t0 = performance.now();
  let replyAudioPath = wavPath;
  let sttMs: number | undefined;
  let llmMs: number | undefined;
  let ttsMs: number | undefined;
  let transcript: string | undefined;
  let reply: string | undefined;
  const mode: 'worker' | 'parrot' = opts.parrot || !opts.voiceUrl ? 'parrot' : 'worker';

  if (mode === 'worker' && opts.voiceUrl) {
    const wavBytes = readFileSync(wavPath);
    const res = await fetch(opts.voiceUrl, {
      method: 'POST',
      headers: {
        'content-type': 'audio/wav',
        ...(opts.voiceToken ? { authorization: `Bearer ${opts.voiceToken}` } : {}),
        ...(callId ? { 'x-blue-call-id': callId } : {}),
        ...(sessionId ? { 'x-blue-session-id': sessionId } : {}),
        ...(peer ? { 'x-blue-peer': peer } : {}),
      },
      body: wavBytes,
    });
    if (res.status === 204) {
      return {
        event: 'voice_turn',
        ts: new Date().toISOString(),
        callId,
        sessionId,
        peer,
        mode,
        utteranceMs,
        roundTripMs: Math.round(performance.now() - t0),
        playMs: 0,
        transcript: '',
      };
    }
    if (!res.ok) {
      throw new Error(`VOICE_BRAIN_HTTP_${res.status}: ${(await res.text()).slice(0, 200)}`);
    }
    const ct = res.headers.get('content-type') ?? 'audio/mpeg';
    const ext = ct.includes('wav') ? 'wav' : ct.includes('aiff') ? 'aiff' : 'mp3';
    replyAudioPath = `${wavPath.replace(/\.wav$/i, '')}-reply.${ext}`;
    const audioBuf = Buffer.from(await res.arrayBuffer());
    writeFileSync(replyAudioPath, audioBuf);

    const numHdr = (k: string) => {
      const v = res.headers.get(k);
      return v && Number.isFinite(Number(v)) ? Number(v) : undefined;
    };
    sttMs = numHdr('x-blue-stt-ms');
    llmMs = numHdr('x-blue-llm-ms');
    ttsMs = numHdr('x-blue-tts-ms');
    transcript = res.headers.get('x-blue-transcript') ?? undefined;
    reply = res.headers.get('x-blue-reply') ?? undefined;
  }

  const roundTripMs = Math.round(performance.now() - t0);
  const tPlay = performance.now();
  await playFn(replyAudioPath);
  const playMs = Math.round(performance.now() - tPlay);

  const receipt: VoiceTurnReceipt = {
    event: 'voice_turn',
    ts: new Date().toISOString(),
    callId,
    sessionId,
    peer,
    mode,
    utteranceMs,
    roundTripMs,
    playMs,
    ...(sttMs !== undefined ? { sttMs } : {}),
    ...(llmMs !== undefined ? { llmMs } : {}),
    ...(ttsMs !== undefined ? { ttsMs } : {}),
    ...(transcript ? { transcript } : {}),
    ...(reply ? { reply } : {}),
  };
  appendAudit(opts.auditLogPath ?? process.env.BLUE_VOICE_AUDIT, receipt as unknown as Record<string, unknown>);
  return receipt;
}

export async function runVoiceLoop(opts: VoiceLoopOptions = {}): Promise<void> {
  const tapBin = opts.tapBin ?? process.env.BLUE_VOICE_TAP ?? join(import.meta.dir, '..', 'native', 'blue-voice-tap');
  const playBin = opts.playBin ?? process.env.BLUE_AUDIO_PLAY ?? join(import.meta.dir, '..', 'native', 'blue-audio-play');
  const device = opts.device ?? process.env.BLUE_AUDIO_DEVICE ?? 'Blue Voice Loopback';
  if (!existsSync(tapBin)) throw new Error(`VOICE_TAP_MISSING: run 'make -C native tap' first (${tapBin})`);
  if (!existsSync(playBin)) throw new Error(`AUDIO_PLAY_MISSING: run 'make -C native play' first (${playBin})`);

  const tap = spawn(tapBin, [], {
    env: {
      ...process.env,
      ...(opts.tapDir ? { BLUE_TAP_DIR: opts.tapDir } : {}),
      ...(opts.vadSilenceMs ? { BLUE_VAD_SILENCE_MS: String(opts.vadSilenceMs) } : {}),
      ...(opts.vadRms ? { BLUE_VAD_RMS: String(opts.vadRms) } : {}),
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });

  let activePlay: ChildProcess | null = null;
  const playAudio = (filePath: string) =>
    new Promise<void>((resolve) => {
      if (activePlay) {
        activePlay.kill('SIGTERM');
        activePlay = null;
      }
      const p = spawn(playBin, [device, filePath], { stdio: 'ignore' });
      activePlay = p;
      p.on('close', () => {
        if (activePlay === p) activePlay = null;
        resolve();
      });
      p.on('error', () => {
        if (activePlay === p) activePlay = null;
        resolve();
      });
    });

  const rl = createInterface({ input: tap.stdout, crlfDelay: Number.POSITIVE_INFINITY });
  for await (const line of rl) {
    if (!line.trim()) continue;
    let ev: { event?: string; path?: string; durationMs?: number };
    try {
      ev = JSON.parse(line);
    } catch {
      continue;
    }
    if (ev.event === 'tap_started') {
      console.error(`[blue:voice-loop] listening (${line})`);
      continue;
    }
    if (ev.event === 'speech_start' && activePlay) {
      // Instant barge-in: stop speaking as soon as the user talks
      activePlay.kill('SIGTERM');
      activePlay = null;
      console.error('[blue:voice-loop] barge-in: stopped playback');
      continue;
    }
    if (ev.event === 'utterance' && ev.path) {
      processVoiceUtterance(ev.path, ev.durationMs ?? 0, { ...opts, device, playBin, playAudio })
        .then((r) => console.log(JSON.stringify(r)))
        .catch((err) => console.error(`[blue:voice-loop] error: ${(err as Error).message}`));
    }
  }
}
