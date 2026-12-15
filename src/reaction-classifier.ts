// Fast reaction classifier for native Apple Messages Tapbacks (Cmd+T + 1..6):
//   love (1, ❤️), like (2, 👍), dislike (3, 👎), laugh (4, 😂), emphasis (5, ‼️), question (6, ❓)
// Runs locally in <1ms so reactions feel instant; optional BLUE_REACT_CLASSIFIER_URL override.

export type TapbackReaction = "love" | "like" | "dislike" | "laugh" | "emphasis" | "question";

const LAUGH_RE = /\b((?:ha){2,}|lol|lmao|rofl|hilarious|funny|lmao+|jk)\b|[😂🤣😆]/i;
const LOVE_RE = /\b(thanks|thank you|thx|love|awesome|amazing|perfect|nice+|good work|great|hell yeah|fucknyesh|fuck yeah|sweet|sick|dope|fire|yay|woohoo)\b|[❤️😍🔥🙌🎉]/i;
const DISLIKE_RE = /\b(bug|broken|failed|failing|stuck|wrong|wtf|no attachments|doesn['’]?t work|not working|error|crash|bad|ugh|annoying|slow|gap of no comms)\b|[👎😡🤬]/i;
const EMPHASIS_RE = /\b(prove it|urgent|asap|right now|immediately|flex|crazy|bleeding edge|show me|let['’]?s go|ship it|boom)\b|!!+/i;
const QUESTION_RE = /\?\s*$|^(what|why|how|when|where|who|can u|can you|can we|could we|should we|do we|does it|is it|are we|would)\b/i;

export function classifyReaction(text: string): TapbackReaction {
  const s = text.trim();
  if (!s) return "like";
  if (LAUGH_RE.test(s)) return "laugh";
  if (DISLIKE_RE.test(s)) return "dislike";
  if (LOVE_RE.test(s)) return "love";
  if (QUESTION_RE.test(s)) return "question";
  if (EMPHASIS_RE.test(s)) return "emphasis";
  return "like";
}
