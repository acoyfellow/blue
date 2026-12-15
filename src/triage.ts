// System-1 Complexity, Urgency & Burst Triage Classifier for Blue SMS/iMessage:
// Passes live behavioral context (burstCount, recentMessages, secondsSinceLastReply) to
// @cf/cloudflare/clef-2 on blue-voice.customer0.dev/api/triage (with <1ms local fallback).

import { classifyReaction, type TapbackReaction } from "./reaction-classifier";

export type ComplexityTier = "trivial" | "quick" | "moderate" | "heavy";
export type MessageIntent = "chat" | "question" | "ops_check" | "bug" | "media" | "research" | "build";
export type UrgencyLevel = "low" | "normal" | "high" | "critical";
export type BurstStrategy = "respond_now" | "coalesce_wait" | "interrupt_and_steer";

export interface TriageContext {
  burstCount?: number; // inbound messages from owner in last 15s
  secondsSinceLastReply?: number;
  recentMessages?: Array<{ from: "owner" | "blue"; text: string; ageSec: number }>;
  inProgress?: boolean;
}

export interface TriageDecision {
  complexity: ComplexityTier;
  intent: MessageIntent;
  urgency: UrgencyLevel;
  burstStrategy: BurstStrategy;
  reaction: TapbackReaction;
  ackDelayMs: number;
  ackMessage: string;
  score: number; // 0..100 predicted effort
  source: "local" | "remote";
}

export const DEFAULT_TRIAGE_URL = "https://blue-voice.customer0.dev/api/triage";

const BUILD_RE = /\b(build|implement|ship|deploy|refactor|architect|create|write|wire|add|upgrade|rewrite|fix|setup|install|make sure|switch)\b/i;
const RESEARCH_RE = /\b(research|brainstorm|compare|investigate|deep|bleeding edge|cutting edge|ideas|options|find me|strategy|analyze|competitor)\b/i;
const MEDIA_RE = /\b(image|video|audio|clip|photo|avatar|vcard|contact card|render|record|screenshot|flex|voice clip|voice note)\b/i;
const OPS_RE = /\b(status|check|reviews?|pi session|cmux|daemon|logs?|running|health|machine|default|air)\b/i;
const BUG_RE = /\b(bug|broken|failed|failing|stuck|error|no image|no attachments|doesn['’]?t work|not working|wtf|gap|dead|hello\?\?)\b/i;
const URGENT_RE = /\b(immediately|urgent|asap|right now|stop|abort|now!|p0|sev0|dead|hello\?\?|wtf)\b/i;
const URL_RE = /https?:\/\/\S+/i;

const INTENT_ACKS: Record<MessageIntent, readonly string[]> = {
  build: [
    "On it — spinning up the build & tests now, back with the receipt shortly.",
    "Building and verifying this live now — hang tight.",
  ],
  research: [
    "Digging into fresh research on this — give me ~15 seconds to pull the sharpest stuff.",
    "Running live research now, back shortly with the breakdown.",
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

export function triageMessageLocal(text: string, ctx?: TriageContext, seed = Date.now()): TriageDecision {
  const s = text.trim();
  const words = s ? s.split(/\s+/).length : 0;
  const sentences = s.split(/[.!?]+/).filter((x) => x.trim().length > 0).length;
  const reaction = classifyReaction(s);
  const burstCount = ctx?.burstCount ?? 1;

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

  if ((s.match(/\?/g) || []).length >= 2) score += 15;
  if (/\b(and also|plus|as well as|10x|100x|1000x)\b/i.test(s)) score += 15;
  score = Math.min(100, score);

  // Urgency & burst strategy
  let urgency: UrgencyLevel = "normal";
  let burstStrategy: BurstStrategy = "respond_now";

  if (URGENT_RE.test(s) || (intent === "bug" && burstCount >= 2)) {
    urgency = "critical";
    burstStrategy = "interrupt_and_steer";
  } else if (burstCount >= 3 || (ctx?.secondsSinceLastReply !== undefined && ctx.secondsSinceLastReply > 30 && burstCount >= 2)) {
    urgency = "high";
    burstStrategy = "interrupt_and_steer";
  } else if (burstCount === 2 && words <= 5) {
    urgency = "normal";
    burstStrategy = "coalesce_wait";
  } else if (words <= 3 && intent === "chat") {
    urgency = "low";
  }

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

  if (urgency === "critical") ackDelayMs = Math.min(ackDelayMs, 1500);
  else if (urgency === "high") ackDelayMs = Math.min(ackDelayMs, 2500);

  return {
    complexity,
    intent,
    urgency,
    burstStrategy,
    reaction,
    ackDelayMs,
    ackMessage: urgency === "critical" ? "On it right now — switching/fixing immediately." : pickFrom(INTENT_ACKS[intent], seed),
    score,
    source: "local",
  };
}

export async function triageMessage(
  text: string,
  opts?: { remoteUrl?: string; timeoutMs?: number; ctx?: TriageContext },
): Promise<TriageDecision> {
  const local = triageMessageLocal(text, opts?.ctx);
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
      body: JSON.stringify({ text, context: opts?.ctx ?? {} }),
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return local;
    const data = (await res.json()) as Partial<TriageDecision>;
    if (!data.complexity || !data.intent) return local;
    return {
      complexity: data.complexity,
      intent: data.intent,
      urgency: data.urgency ?? local.urgency,
      burstStrategy: data.burstStrategy ?? local.burstStrategy,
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
