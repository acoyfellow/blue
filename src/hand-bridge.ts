// GP-30: Blue + Hand Unified Personal OS Bridge.
// Maps natural Voice/SMS device intents into structured acoyfellow/hand envelopes
// with explicit confirmation gates on destructive actions.

export type HandTargetDevice = "mac" | "ios_usb";

export interface HandCommandEnvelope {
  device: HandTargetDevice;
  tool: "hand_activate" | "hand_act" | "hand_type" | "hand_outline" | "hand_ios_ax";
  app?: string;
  intent: string;
  requiresConfirm: boolean;
}

const DESTRUCTIVE_RE = /\b(delete|remove|send|purchase|buy|pay|transfer|wipe|erase|reset|confirm)\b/i;

export function parseHandIntent(text: string): HandCommandEnvelope | null {
  const s = text.trim();
  const iosM = s.match(/^(?:on\s+iphone|iphone)[:,\s]+(.+)$/i);
  if (iosM) {
    const intent = iosM[1].trim();
    return {
      device: "ios_usb",
      tool: "hand_ios_ax",
      intent,
      requiresConfirm: DESTRUCTIVE_RE.test(intent),
    };
  }
  const macOpenM = s.match(/^open\s+([A-Za-z0-9 ._-]+?)\s+on\s+mac$/i);
  if (macOpenM) {
    return {
      device: "mac",
      tool: "hand_activate",
      app: macOpenM[1].trim(),
      intent: `Activate ${macOpenM[1].trim()}`,
      requiresConfirm: false,
    };
  }
  const macActM = s.match(/^(?:on\s+mac|mac)[:,\s]+(.+)$/i);
  if (macActM) {
    const intent = macActM[1].trim();
    return {
      device: "mac",
      tool: "hand_act",
      intent,
      requiresConfirm: DESTRUCTIVE_RE.test(intent),
    };
  }
  return null;
}
