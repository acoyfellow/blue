// Semantic endpointing heuristic (inspired by SayWhen / low-regret early speech):
// - Complete question/statement (?, ., !) -> fast 350ms silence window
// - Mid-thought continuation word (and, but, so, um, uh, like, or, because, well, to, that) -> 1600ms
// - Neutral -> 700ms

const CONTINUATION_RE = /\b(and|but|so|um|uh|umm|uhh|like|or|because|well|if|when|that|to|the|a|an|for|with|about)\s*[,…]?$/i;
const COMPLETE_RE = /[.?!]\s*$/;

export function computeEndpointDelayMs(interimTranscript: string): number {
  const s = interimTranscript.trim();
  if (!s) return 700;
  if (CONTINUATION_RE.test(s)) return 1600;
  if (COMPLETE_RE.test(s) && s.split(/\s+/).length >= 2) return 350;
  return 700;
}
