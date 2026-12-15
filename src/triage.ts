// System-1 Complexity & UX Triage Classifier for Blue SMS/iMessage:
// Ranks every inbound message across 3 fast dimensions:
//   1. complexity: "trivial" | "quick" | "moderate" | "heavy"
//   2. intent:     "chat" | "question" | "ops_check" | "bug" | "media" | "research" | "build"
//   3. ackDelayMs: dynamic wait before sending a tailored initial ack (2.5s heavy -> 15s trivial)
// Runs locally in <1ms, with optional remote fast-classifier hook (BLUE_TRIAGE_URL, e.g. @cf/cloudflare/clef-2).

import { classifyReaction, type TapbackReaction } from "./reaction-classifier";

export type ComplexityTier = "trivial" | "quick" | "moderate" | "heavy";
export type MessageIntent = "chat" | "question" | "ops_check" | "bug" | "media" | "research" | "build";

export interface TriageDecision {
  complexity: ComplexityTier;
  intent: MessageIntent;
  reaction: TapbackReaction;
  ackDelayMs: number;
  ackMessage: string;
  score: number; // 0..100 predicted effort
  source: "local" | "remote";
}

const BUILD_RE = /\b(build|implement|ship|deploy|refactor|architect|create|write|wire|add|upgrade|rewrite|fix|setup|install|make sure)\b/i;
const RESEARCH_RE = /\b(research|brainstorm|compare|investigate|deep|bleeding edge|cutting edge|ideas|options|find me|strategy)\b/i;
const MEDIA_RE = /\b(image|video|audio|clip|photo|avatar|vcard|contact card|render|record|screenshot|flex)\b/i;
const OPS_RE = /\b(status|check|reviews?|pi session|cmux|daemon|logs?|running|health|machine|default|air)\b/i;
const BUG_RE = /\b(bug|broken|failed|failing|stuck|error|no image|no attachments|doesn['’]?t work|not working|wtf|gap)\b/i;
const URL_RE = /https?:\/\/\S+/i;

const INTENT_ACKS: Record<MessageIntent, readonly string[]> = {
  build: [
    "On it — spinning up the build & tests now, back with the receipt shortly.",
    "Building and verifying this live now — hang tight.",
    "Implementing this cleanly and running the test suite, back in a moment.",
  ],
  research: [
    "Digging into fresh research on this — give me ~15 seconds to pull the sharpest stuff.",
    "Running live web & GitHub research now, back shortly with the breakdown.",
    "Pulling live examples and ranking the best angles — one sec.",
  ],
  media: [
    "Generating and staging the media on air — dropping it into iMessage shortly.",
    "Rendering this now — will send the attachment as soon as it's ready.",
  ],
  ops_check: [
    "Checking live status right now — back in a few seconds.",
    "Pinging the machine and reading live state — one sec.",
  ],
  bug: [
    "Looking straight at the logs and live state now to find the root cause.",
    "Diagnosing this live right now — will report what's actually failing shortly.",
  ],
  question: [
    "Checking the exact details on this — back in a few seconds.",
    "Looking into that now, hang tight.",
  ],
  chat: [
    "Still on it — back in a moment.",
    "Chewing through this — one sec.",
  ],
};

function pickFrom(pool: readonly string[], seed: number): string {
  return pool[Math.abs(seed) % pool.length];
}

export function triageMessageLocal(text: string, seed = Date.now()): TriageDecision {
  const s = text.trim();
  const words = s ? s.split(/\s+/).length : 0;
  const sentences = s.split(/[.!?]+/).filter((x) => x.trim().length > 0).length;
  const reaction = classifyReaction(s);

  let score = 0;
  if (words > 25) score += 35;
  else if (words > 12) score += 20;
  else if (words > 5) score += 10;
  if (sentences >= 3) score += 20;
  else if (sentences === 2) score += 10;

  let intent: MessageIntent = "chat";
  if (BUG_RE.test(s)) {
    intent = "bug";
    score += 30;
  } else if (BUILD_RE.test(s)) {
    intent = "build";
    score += 45;
  } else if (RESEARCH_RE.test(s)) {
    intent = "research";
    score += 45;
  } else if (MEDIA_RE.test(s)) {
    intent = "media";
    score += 35;
  } else if (OPS_RE.test(s)) {
    intent = "ops_check";
    score += 25;
  } else if (URL_RE.test(s)) {
    intent = "research";
    score += 30;
  } else if (/\?/.test(s) || /^(what|why|how|can|should|does|is)\b/i.test(s)) {
    intent = "question";
    score += 10;
  }

  // Multi-part ask bonus ("and", numbered lists, multiple questions)
  const qMarks = (s.match(/\?/g) || []).length;
  if (qMarks >= 2) score += 15;
  if (/\b(and also|plus|as well as|10x|100x|1000x)\b/i.test(s)) score += 15;

  score = Math.min(100, score);

  let complexity: ComplexityTier;
  let ackDelayMs: number;
  if (score >= 60) {
    complexity = "heavy";
    ackDelayMs = 2500;
  } else if (score >= 35) {
    complexity = "moderate";
    ackDelayMs = 5000;
  } else if (score >= 18) {
    complexity = "quick";
    ackDelayMs = 8000;
  } else {
    complexity = "trivial";
    ackDelayMs = 15000;
  }

  return {
    complexity,
    intent,
    reaction,
    ackDelayMs,
    ackMessage: pickFrom(INTENT_ACKS[intent], seed),
    score,
    source: "local",
  };
}

export const DEFAULT_TRIAGE_URL = "https://blue-voice.customer0.dev/api/triage";

export async function triageMessage(text: string, opts?: { remoteUrl?: string; timeoutMs?: number }): Promise<TriageDecision> {
  const local = triageMessageLocal(text);
  const url = opts?.remoteUrl ?? process.env.BLUE_TRIAGE_URL ?? DEFAULT_TRIAGE_URL;
  if (!url) return local;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), opts?.timeoutMs ?? 900);
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(process.env.BLUE_VOICE_TOKEN ? { Authorization: `Bearer ${process.env.BLUE_VOICE_TOKEN}` } : {}),
      },
      body: JSON.stringify({ text }),
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return local;
    const data = (await res.json()) as Partial<TriageDecision>;
    if (!data.complexity || !data.intent) return local;
    return {
      complexity: data.complexity,
      intent: data.intent,
      reaction: data.reaction ?? local.reaction,
      ackDelayMs: typeof data.ackDelayMs === "number" ? data.ackDelayMs : local.ackDelayMs,
      ackMessage: data.ackMessage || local.ackMessage,
      score: typeof data.score === "number" ? data.score : local.score,
      source: "remote",
    };
  } catch {
    return local;
  }
}
