// GP-21: Native Apple iMessage Bubble & Screen Effects classifier & descriptor.
// Maps semantic intent -> Apple Messages native effect names (zero private APIs).

export type BlueEffect =
  | "none"
  | "slam"
  | "loud"
  | "gentle"
  | "invisible_ink"
  | "confetti"
  | "fireworks"
  | "lasers";

export interface EffectSelection {
  effect: BlueEffect;
  category: "none" | "bubble" | "screen";
  appleLabel: string;
}

const LABELS: Record<BlueEffect, { category: "none" | "bubble" | "screen"; label: string }> = {
  none: { category: "none", label: "None" },
  slam: { category: "bubble", label: "Slam" },
  loud: { category: "bubble", label: "Loud" },
  gentle: { category: "bubble", label: "Gentle" },
  invisible_ink: { category: "bubble", label: "Invisible Ink" },
  confetti: { category: "screen", label: "Confetti" },
  fireworks: { category: "screen", label: "Fireworks" },
  lasers: { category: "screen", label: "Lasers" },
};

export function selectMessageEffect(
  text: string,
  opts?: { explicit?: BlueEffect; quietHours?: boolean; sensitive?: boolean },
): EffectSelection {
  if (opts?.explicit) {
    const meta = LABELS[opts.explicit] ?? LABELS.none;
    return { effect: opts.explicit, category: meta.category, appleLabel: meta.label };
  }
  if (opts?.sensitive || /\b(secret|token|password|otp|one-time|invisible ink)\b/i.test(text)) {
    return { effect: "invisible_ink", category: "bubble", appleLabel: "Invisible Ink" };
  }
  if (/\b(p0|sev0|prod down|outage|critical alert)\b/i.test(text)) {
    return { effect: "slam", category: "bubble", appleLabel: "Slam" };
  }
  if (/\b(shipped|launched|mission complete|all \d+\/\d+ pass|merged to main)\b/i.test(text) && !opts?.quietHours) {
    return { effect: "confetti", category: "screen", appleLabel: "Confetti" };
  }
  if (opts?.quietHours) {
    return { effect: "gentle", category: "bubble", appleLabel: "Gentle" };
  }
  return { effect: "none", category: "none", appleLabel: "None" };
}
