/**
 * Ultra-fast Cloudflare Workers AI Voice Brain for Blue.
 *
 * Single HTTP hop from `air` (`blue voice loop`):
 *   POST /voice (audio/wav, 16kHz mono)
 *     1. STT: @cf/deepgram/nova-3
 *     2. LLM: @cf/meta/llama-3.3-70b-instruct-fp8-fast (terse, natural spoken voice replies)
 *     3. TTS: @cf/deepgram/aura-2-en (returns raw audio/mpeg directly)
 *
 * Headers returned:
 *   x-blue-transcript, x-blue-reply, x-blue-stt-ms, x-blue-llm-ms, x-blue-tts-ms
 *
 * Zero secrets on air — only one revocable Bearer token (BLUE_VOICE_TOKEN).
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

// Per-isolate warm conversation history keyed by sessionId or callId (fast path)
const histories = new Map<string, Turn[]>();

const DEFAULT_SYSTEM = [
  'You are Blue, Jordan’s personal voice operator on a live FaceTime Audio call.',
  'Be warm, sharp, direct, and concise. Answer in 1 to 2 short spoken sentences unless Jordan asks for detail.',
  'Never read markdown, bullet points, or code blocks out loud.',
].join(' ');

function safeHeader(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').replace(/[^\x20-\x7e]/g, '').slice(0, 400);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/health') {
      return Response.json({ ok: true, service: 'blue-voice-brain', models: { stt: 'nova-3', llm: 'llama-3.3-70b-fp8-fast', tts: 'aura-2-en' } });
    }
    if (url.pathname !== '/voice' || request.method !== 'POST') {
      return new Response('Not Found', { status: 404 });
    }

    if (env.BLUE_VOICE_TOKEN) {
      if (request.headers.get('authorization') !== `Bearer ${env.BLUE_VOICE_TOKEN}`) {
        return Response.json({ error: 'unauthorized' }, { status: 401 });
      }
    }

    const sessionKey =
      request.headers.get('x-blue-session-id') ||
      request.headers.get('x-blue-call-id') ||
      'default';

    const audioBytes = new Uint8Array(await request.arrayBuffer());
    if (audioBytes.byteLength < 100) {
      return Response.json({ error: 'empty audio' }, { status: 400 });
    }

    // 1. Speech-to-Text (@cf/deepgram/nova-3)
    const tStt = performance.now();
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
    const sttMs = Math.round(performance.now() - tStt);

    const transcript = (
      sttRes?.results?.channels?.[0]?.alternatives?.[0]?.transcript ??
      sttRes?.text ??
      ''
    ).trim();

    if (!transcript) {
      return new Response(null, {
        status: 204,
        headers: { 'x-blue-stt-ms': String(sttMs), 'x-blue-transcript': '' },
      });
    }

    // 2. Fast LLM turn (@cf/meta/llama-3.3-70b-instruct-fp8-fast)
    const tLlm = performance.now();
    const history = histories.get(sessionKey) ?? [];
    history.push({ role: 'user', content: transcript });
    const recent = history.slice(-12);

    const llmRes = (await env.AI.run('@cf/meta/llama-3.3-70b-instruct-fp8-fast', {
      messages: [{ role: 'system', content: env.BLUE_SYSTEM_PROMPT || DEFAULT_SYSTEM }, ...recent],
      max_tokens: 120,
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

    // 3. Fast Text-to-Speech (@cf/deepgram/aura-2-en)
    const tTts = performance.now();
    const ttsRes = (await env.AI.run(
      '@cf/deepgram/aura-2-en',
      {
        text: reply,
        speaker: env.BLUE_TTS_SPEAKER || 'luna',
        encoding: 'mp3',
      },
      { returnRawResponse: true },
    )) as Response | ReadableStream | ArrayBuffer;
    const ttsMs = Math.round(performance.now() - tTts);

    const body = ttsRes instanceof Response ? ttsRes.body : ttsRes;
    const contentType = ttsRes instanceof Response ? ttsRes.headers.get('content-type') || 'audio/mpeg' : 'audio/mpeg';

    return new Response(body as BodyInit, {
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
