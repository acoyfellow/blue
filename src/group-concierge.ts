// Silent-by-default iMessage Group-Chat Concierge:
//   - 100% silent in human group chats unless @<agent> or @all is mentioned.
//   - Supports "@blue summarize [N]" / "@blue catchup [N]" to distill the last N group messages
//     with automatic OTP redaction.
import { redactOtp } from "./messages";

export type ConciergeAction =
  | { kind: "ignore" }
  | { kind: "summarize"; limit: number }
  | { kind: "respond"; prompt: string };

export function parseGroupConcierge(text: string, agentName = "blue"): ConciergeAction {
  const clean = text.trim();
  const safeName = agentName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const mentionRe = new RegExp(`(?:^|\\s)(@${safeName}|@all)\\b`, "i");
  if (!mentionRe.test(clean)) return { kind: "ignore" };

  const stripped = clean.replace(new RegExp(`@${safeName}\\b|@all\\b`, "gi"), "").trim();
  const sumMatch = stripped.match(/^(?:summarize|summary|catchup|catch\s+up|tldr|tl;dr)(?:\s+(\d{1,3}))?\b/i);
  if (sumMatch) {
    const raw = sumMatch[1] ? Number(sumMatch[1]) : 50;
    const limit = Math.max(5, Math.min(200, Number.isFinite(raw) ? raw : 50));
    return { kind: "summarize", limit };
  }
  return { kind: "respond", prompt: stripped || clean };
}

export interface GroupTranscriptLine {
  sender: string;
  text: string;
  ts?: string;
}

export function formatGroupCatchupPrompt(lines: GroupTranscriptLine[], chatName = "Group Chat"): string {
  const body = lines
    .map((l) => `${l.sender}: ${redactOtp(l.text).trim()}`)
    .filter((l) => !l.endsWith(":"))
    .join("\n");
  return `[Group Catch-Up Request for "${chatName}" — ${lines.length} recent messages]\nSummarize the key topics, decisions, and open questions concisely in 3-5 bullets:\n\n${body}`;
}
