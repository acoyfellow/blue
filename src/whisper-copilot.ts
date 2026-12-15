// GP-28: Ambient AirPods "Mid-Call Whisper Co-Pilot" (opt-in quiet listener).
// Strictly OFF by default. During an opted-in work call, detects direct factual/codebase/metric
// questions and produces a short (<=18 words) whisper + Retina iMessage card with cooldown protection.

export interface CopilotState {
  enabled: boolean;
  lastWhisperAt: number;
  cooldownMs: number;
}

export interface CopilotDecision {
  shouldWhisper: boolean;
  reason: string;
  query?: string;
  next: CopilotState;
}

const FACT_QUESTION_RE = /\b(what(?:'s| is| was)|how many|which pr|what commit|what version|latency|status of|did we ship|where is)\b/i;

export function createCopilotState(enabled = false, cooldownMs = 20_000): CopilotState {
  return { enabled, lastWhisperAt: 0, cooldownMs };
}

export function evaluateMidCallUtterance(
  state: CopilotState,
  transcript: string,
  now = Date.now(),
): CopilotDecision {
  if (!state.enabled) {
    return { shouldWhisper: false, reason: "opt_in_disabled", next: state };
  }
  const s = transcript.trim();
  if (s.length < 10 || (!s.includes("?") && !FACT_QUESTION_RE.test(s))) {
    return { shouldWhisper: false, reason: "not_a_factual_question", next: state };
  }
  if (state.lastWhisperAt > 0 && now - state.lastWhisperAt < state.cooldownMs) {
    return { shouldWhisper: false, reason: "cooldown_active", next: state };
  }
  return {
    shouldWhisper: true,
    reason: "factual_question_detected",
    query: s,
    next: { ...state, lastWhisperAt: now },
  };
}

export function formatWhisperConcise(answer: string, maxWords = 18): string {
  const words = answer.trim().split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) return words.join(" ");
  return words.slice(0, maxWords).join(" ") + "…";
}
