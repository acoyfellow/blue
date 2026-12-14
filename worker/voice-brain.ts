/**
 * Ultra-fast Cloudflare Workers AI Voice Brain for Blue.
 *
 * Two transports:
 *  1. Streaming WebSocket (GET /ws) — <700 ms voice-to-voice:
 *     - Client streams raw 16 kHz mono Int16 PCM binary frames continuously.
 *     - Worker pipes PCM straight into Workers AI `@cf/deepgram/flux` WebSocket
 *       (streaming STT + built-in turn detection -> ~0 ms post-speech STT wait).
 *     - On `StartOfTurn`, immediately sends `{"type":"barge_in"}` to stop playback.
 *     - On `EndOfTurn` with non-empty transcript, runs `@cf/meta/llama-3.1-8b-instruct-fast`
 *       (~126 ms) -> `@cf/deepgram/aura-2-en` (~376 ms) and pushes binary MP3 + JSON
 *       `{"type":"voice_turn",...}` receipt straight back on the same WebSocket.
 *  2. Batch HTTP fallback (POST /voice) — audio/wav -> audio/mpeg.
 *
 * Zero secrets on air — protected by one revocable Bearer token (BLUE_VOICE_TOKEN).
 */

export interface Env {
  AI: {
    run(model: string, input: Record<string, unknown>, opts?: Record<string, unknown>): Promise<unknown>;
  };
  BLUE_VOICE_TOKEN?: string;
  BLUE_SYSTEM_PROMPT?: string;
  BLUE_TTS_SPEAKER?: string;
}

interface Turn {
  role: 'user' | 'assistant';
  content: string;
}

const histories = new Map<string, Turn[]>();

const DEFAULT_SYSTEM = [
  'You are Blue, Jordan’s personal voice operator on a live FaceTime Audio call.',
  'Be warm, sharp, direct, and ultra-concise. Reply in ONE short spoken sentence under 12 words unless Jordan asks for detail. Be honest about your capabilities.',
  'Never read markdown, bullet points, or code blocks out loud.',
].join(' ');

function safeHeader(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').replace(/[^\x20-\x7e]/g, '').slice(0, 400);
}

async function runLlmAndTts(
  env: Env,
  sessionKey: string,
  transcript: string,
  llmModel = '@cf/meta/llama-3.1-8b-instruct-fast',
): Promise<{ reply: string; llmMs: number; ttsMs: number; audio: ArrayBuffer; contentType: string }> {
  const tLlm = performance.now();
  const history = histories.get(sessionKey) ?? [];
  history.push({ role: 'user', content: transcript });
  const recent = history.slice(-10);

  const llmRes = (await env.AI.run(llmModel, {
    messages: [{ role: 'system', content: env.BLUE_SYSTEM_PROMPT || DEFAULT_SYSTEM }, ...recent],
    max_tokens: 36,
    temperature: 0.4,
  })) as { response?: string; choices?: { message?: { content?: string } }[] };
  const llmMs = Math.round(performance.now() - tLlm);

  const reply = (
    llmRes?.response ??
    llmRes?.choices?.[0]?.message?.content ??
    'Got it.'
  ).trim();

  history.push({ role: 'assistant', content: reply });
  histories.set(sessionKey, history.slice(-20));

  const tTts = performance.now();
  const ttsRes = (await env.AI.run(
    '@cf/deepgram/aura-2-en',
    {
      text: reply,
      speaker: env.BLUE_TTS_SPEAKER || 'luna',
      encoding: 'mp3',
    },
    { returnRawResponse: true },
  )) as Response;
  const audio = await ttsRes.arrayBuffer();
  const ttsMs = Math.round(performance.now() - tTts);
  const contentType = ttsRes.headers.get('content-type') || 'audio/mpeg';

  return { reply, llmMs, ttsMs, audio, contentType };
}

async function handleVoiceWebSocket(request: Request, env: Env): Promise<Response> {
  const sessionKey =
    request.headers.get('x-blue-session-id') ||
    request.headers.get('x-blue-call-id') ||
    'ws_default';

  const pair = new WebSocketPair();
  const [client, server] = Object.values(pair);
  server.accept();

  // Connect upstream to Workers AI @cf/deepgram/flux streaming WebSocket STT
  const fluxResp = (await env.AI.run(
    '@cf/deepgram/flux',
    {
      encoding: 'linear16',
      sample_rate: '16000',
      eot_threshold: '0.8',
    },
    { websocket: true },
  )) as Response & { webSocket?: WebSocket };

  const fluxWs = fluxResp.webSocket;
  if (!fluxWs) {
    server.send(JSON.stringify({ type: 'error', detail: 'flux websocket unavailable' }));
    server.close(1011, 'flux unavailable');
    return new Response(null, { status: 101, webSocket: client });
  }
  fluxWs.accept();

  let inFlight = false;
  let suppressBargeUntil = 0;

  fluxWs.addEventListener('message', async (ev) => {
    if (typeof ev.data !== 'string') return;
    let msg: { type?: string; event?: string; transcript?: string };
    try {
      msg = JSON.parse(ev.data);
    } catch {
      return;
    }

    const kind = msg.event ?? msg.type ?? '';
    if (kind === 'StartOfTurn') {
      if (!inFlight && Date.now() > suppressBargeUntil) {
        server.send(JSON.stringify({ type: 'barge_in' }));
      }
      return;
    }

    if (kind === 'EndOfTurn') {
      const transcript = (msg.transcript ?? '').trim();
      if (!transcript || inFlight) return;
      inFlight = true;
      const tTurn = performance.now();
      try {
        const { reply, llmMs, ttsMs, audio } = await runLlmAndTts(env, sessionKey, transcript);
        const firstAudioMs = Math.round(performance.now() - tTurn);
        suppressBargeUntil = Date.now() + 3000;
        server.send(audio);
        server.send(
          JSON.stringify({
            type: 'voice_turn',
            event: 'voice_turn',
            mode: 'ws_flux',
            sessionId: sessionKey,
            transcript,
            reply,
            llmMs,
            ttsMs,
            firstAudioMs,
          }),
        );
      } catch (err) {
        server.send(JSON.stringify({ type: 'error', detail: (err as Error).message }));
      } finally {
        inFlight = false;
      }
    }
  });

  fluxWs.addEventListener('close', (ce) => {
    try { server.send(JSON.stringify({ type: 'flux_closed', code: ce.code, reason: ce.reason })); } catch {}
    try {
      server.close();
    } catch {}
  });

  server.addEventListener('message', (ev) => {
    if (ev.data instanceof ArrayBuffer || ArrayBuffer.isView(ev.data)) {
      fluxWs.send(ev.data);
    }
  });

  server.addEventListener('close', () => {
    try {
      fluxWs.close();
    } catch {}
  });

  server.send(JSON.stringify({ type: 'ready', sessionId: sessionKey, stt: 'flux', llm: 'llama-3.1-8b-instruct-fast', tts: 'aura-2-en' }));
  return new Response(null, { status: 101, webSocket: client });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/health') {
      return Response.json({
        ok: true,
        service: 'blue-voice-brain',
        transports: ['ws:/ws', 'http:/voice'],
        models: { stt: 'flux|nova-3|whisper', llm: 'llama-3.1-8b-instruct-fast', tts: 'aura-2-en' },
      });
    }

    if (env.BLUE_VOICE_TOKEN) {
      const auth = request.headers.get('authorization');
      const qp = url.searchParams.get('token');
      if (auth !== `Bearer ${env.BLUE_VOICE_TOKEN}` && qp !== env.BLUE_VOICE_TOKEN) {
        return Response.json({ error: 'unauthorized' }, { status: 401 });
      }
    }

    if (url.pathname === '/ws' && request.headers.get('upgrade')?.toLowerCase() === 'websocket') {
      return handleVoiceWebSocket(request, env);
    }

    if (url.pathname !== '/voice' || request.method !== 'POST') {
      return new Response('Not Found', { status: 404 });
    }

    const sessionKey =
      request.headers.get('x-blue-session-id') ||
      request.headers.get('x-blue-call-id') ||
      'default';

    const audioBytes = new Uint8Array(await request.arrayBuffer());
    if (audioBytes.byteLength < 100) {
      return Response.json({ error: 'empty audio' }, { status: 400 });
    }

    const tStt = performance.now();
    const sttMode = url.searchParams.get('stt') ?? 'whisper';
    let transcript = '';
    if (sttMode === 'whisper') {
      const b64 = btoa(String.fromCharCode(...audioBytes));
      const res = (await env.AI.run('@cf/openai/whisper-large-v3-turbo', { audio: b64 })) as { text?: string };
      transcript = (res?.text ?? '').trim();
    } else {
      const sttRes = (await env.AI.run('@cf/deepgram/nova-3', {
        audio: {
          body: new ReadableStream({
            start(c) {
              c.enqueue(audioBytes);
              c.close();
            },
          }),
          contentType: request.headers.get('content-type') || 'audio/wav',
        },
        detect_language: false,
        smart_format: true,
      })) as { results?: { channels?: { alternatives?: { transcript?: string }[] }[] }; text?: string };
      transcript = (
        sttRes?.results?.channels?.[0]?.alternatives?.[0]?.transcript ??
        sttRes?.text ??
        ''
      ).trim();
    }
    const sttMs = Math.round(performance.now() - tStt);

    if (!transcript) {
      return new Response(null, {
        status: 204,
        headers: { 'x-blue-stt-ms': String(sttMs), 'x-blue-transcript': '' },
      });
    }

    const llmModel =
      url.searchParams.get('llm') === '70b'
        ? '@cf/meta/llama-3.3-70b-instruct-fp8-fast'
        : '@cf/meta/llama-3.1-8b-instruct-fast';

    const { reply, llmMs, ttsMs, audio, contentType } = await runLlmAndTts(env, sessionKey, transcript, llmModel);

    return new Response(audio, {
      status: 200,
      headers: {
        'content-type': contentType,
        'x-blue-transcript': safeHeader(transcript),
        'x-blue-reply': safeHeader(reply),
        'x-blue-stt-ms': String(sttMs),
        'x-blue-llm-ms': String(llmMs),
        'x-blue-tts-ms': String(ttsMs),
      },
    });
  },
};
