import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { processVoiceUtterance } from '../src/index.ts';

let dir = '';

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'blue-voice-loop-test-'));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('blue voice loop', () => {
  test('POSTs captured WAV with call/session headers, writes reply audio, plays it, and logs latency receipt', async () => {
    const wavPath = join(dir, 'utt-1.wav');
    const activeCallPath = join(dir, 'active-call.json');
    const auditPath = join(dir, 'audit-voice.jsonl');
    writeFileSync(wavPath, Buffer.from('RIFF....WAVEfmt dummy-wav-bytes'));
    writeFileSync(
      activeCallPath,
      JSON.stringify({ callId: 'call_42', sessionId: 'sess_fast_chat', peer: '+12152601407', state: 'connected' }),
    );

    let seenHeaders: Record<string, string | null> = {};
    const srv = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      async fetch(req) {
        seenHeaders = {
          auth: req.headers.get('authorization'),
          callId: req.headers.get('x-blue-call-id'),
          sessionId: req.headers.get('x-blue-session-id'),
          peer: req.headers.get('x-blue-peer'),
        };
        return new Response(Buffer.from('ID3-fake-mp3-audio'), {
          headers: {
            'content-type': 'audio/mpeg',
            'x-blue-transcript': 'hey blue how fast are you',
            'x-blue-reply': 'sub second on Cloudflare edge',
            'x-blue-stt-ms': '180',
            'x-blue-llm-ms': '290',
            'x-blue-tts-ms': '210',
          },
        });
      },
    });

    try {
      const played: string[] = [];
      const receipt = await processVoiceUtterance(wavPath, 1150, {
        voiceUrl: `http://127.0.0.1:${srv.port}/voice`,
        voiceToken: 'tok_123',
        activeCallPath,
        auditLogPath: auditPath,
        playAudio: async (file) => {
          played.push(file);
        },
      });

      expect(seenHeaders).toEqual({
        auth: 'Bearer tok_123',
        callId: 'call_42',
        sessionId: 'sess_fast_chat',
        peer: '+12152601407',
      });
      expect(played.length).toBe(1);
      expect(played[0]?.endsWith('-reply.mp3')).toBe(true);
      expect(receipt.mode).toBe('worker');
      expect(receipt.sttMs).toBe(180);
      expect(receipt.llmMs).toBe(290);
      expect(receipt.ttsMs).toBe(210);
      expect(receipt.transcript).toBe('hey blue how fast are you');
      expect(receipt.reply).toBe('sub second on Cloudflare edge');
      expect(readFileSync(auditPath, 'utf8')).toContain('sub second on Cloudflare edge');
    } finally {
      srv.stop(true);
    }
  });
});
