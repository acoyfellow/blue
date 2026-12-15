// GP-25: Strict E.164 Caller Authority & Fail-Closed AMBIGUOUS_ACTION Guard
// Inspired by kingbootoshi/facetime-bridge:
//   - Only exact E.164 (+[1-9]\d{7,14}) is valid (never display names, emails, or suffixes)
//   - Only authorizes an action-owning Notification Center card with 1 exact match
//   - Multiple matching cards fail closed with AMBIGUOUS_ACTION

export interface AxNotificationCard {
  cardId: string;
  texts: string[];
  actionLabel: string; // e.g. "Accept" or "Click to Call"
}

export type CallerAuthVerdict =
  | { ok: true; decision: "ALLOW"; cardId: string; normalizedE164: string }
  | { ok: false; decision: "INVALID_E164" | "DENY" | "AMBIGUOUS_ACTION"; reason: string };

const E164_RE = /^\+[1-9]\d{7,14}$/;

export function validateE164(raw: string | undefined | null): string | null {
  if (!raw || typeof raw !== "string") return null;
  if (!E164_RE.test(raw)) return null;
  return raw;
}

export function cardMatchesE164(card: AxNotificationCard, e164: string): boolean {
  const digits = e164.slice(1);
  return card.texts.some((t) => {
    const trimmed = t.trim();
    if (trimmed.includes(e164)) return true;
    const onlyDigits = trimmed.replace(/\D/g, "");
    return onlyDigits === digits;
  });
}

export function evaluateCallCardAuthority(
  rawAuthorizedE164: string | undefined | null,
  cards: AxNotificationCard[],
  expectedAction?: string,
): CallerAuthVerdict {
  const e164 = validateE164(rawAuthorizedE164);
  if (!e164) {
    return { ok: false, decision: "INVALID_E164", reason: "Authorized caller must be strict E.164 (+[1-9]\\d{7,14})" };
  }

  const matching = cards.filter((c) => {
    if (expectedAction && c.actionLabel !== expectedAction) return false;
    return cardMatchesE164(c, e164);
  });

  if (matching.length === 0) {
    return { ok: false, decision: "DENY", reason: "No action-owning card matched exact authorized E.164" };
  }
  if (matching.length > 1) {
    return { ok: false, decision: "AMBIGUOUS_ACTION", reason: `Multiple (${matching.length}) cards matched authorized E.164` };
  }
  return { ok: true, decision: "ALLOW", cardId: matching[0].cardId, normalizedE164: e164 };
}
