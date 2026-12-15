// GP-15: Inbound Tapbacks as a 1-Thumb Control Plane.
// Maps macOS chat.db associated_message_type (2000..2005) + target bubble text
// into actionable control commands without typing a single character.

export type TapbackTypeCode = 2000 | 2001 | 2002 | 2003 | 2004 | 2005;

export type TapbackActionKind =
  | "approve"
  | "reject"
  | "expand_deeper"
  | "pin_memory"
  | "ignore";

export interface TapbackControlEvent {
  action: TapbackActionKind;
  reactionName: "love" | "like" | "dislike" | "laugh" | "emphasize" | "question" | "unknown";
  targetGuid: string;
  targetSnippet: string;
  promptForAgent?: string;
}

export function normalizeTargetGuid(rawGuid: string | null | undefined): string {
  if (!rawGuid) return "";
  // Apple prefixes associated_message_guid with "p:0/" or "bp:"
  return rawGuid.replace(/^(?:p:\d+\/|bp:)/i, "").trim();
}

export function classifyInboundTapback(
  code: number,
  rawTargetGuid: string,
  targetText: string,
): TapbackControlEvent {
  const targetGuid = normalizeTargetGuid(rawTargetGuid);
  const snippet = targetText.trim().slice(0, 180);
  const isDecisionCard = /(review card|pr #|mcp#|!1\d+|go\/drop|approve|decision|drafts)/i.test(targetText);

  switch (code) {
    case 2001: // 👍 Like
      if (isDecisionCard) {
        return {
          action: "approve",
          reactionName: "like",
          targetGuid,
          targetSnippet: snippet,
          promptForAgent: `[Tapback 👍 APPROVE on "${snippet}"] User approved this card with a 👍 Tapback.`,
        };
      }
      return { action: "ignore", reactionName: "like", targetGuid, targetSnippet: snippet };

    case 2002: // 👎 Dislike
      return {
        action: "reject",
        reactionName: "dislike",
        targetGuid,
        targetSnippet: snippet,
        promptForAgent: `[Tapback 👎 REJECT/DROP on "${snippet}"] User rejected/flagged this item with a 👎 Tapback.`,
      };

    case 2005: // ❓ Question
      return {
        action: "expand_deeper",
        reactionName: "question",
        targetGuid,
        targetSnippet: snippet,
        promptForAgent: `[Tapback ❓ EXPAND on "${snippet}"] Give a deeper technical breakdown and exact links for that reply.`,
      };

    case 2004: // ‼️ Emphasize
      return {
        action: "pin_memory",
        reactionName: "emphasize",
        targetGuid,
        targetSnippet: snippet,
        promptForAgent: `[Tapback ‼️ PIN on "${snippet}"] Pin and save this key item to durable Desk/Memory.`,
      };

    case 2000:
      return { action: "ignore", reactionName: "love", targetGuid, targetSnippet: snippet };
    case 2003:
      return { action: "ignore", reactionName: "laugh", targetGuid, targetSnippet: snippet };
    default:
      return { action: "ignore", reactionName: "unknown", targetGuid, targetSnippet: snippet };
  }
}
