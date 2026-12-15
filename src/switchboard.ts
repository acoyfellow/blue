export type SwitchboardCommand =
  | { kind: "threads" }
  | { kind: "status" }
  | { kind: "new"; title?: string }
  | { kind: "switch"; query: string }
  | { kind: "message"; text: string };

export interface SessionSummary {
  id: string;
  name?: string | null;
  updated_at?: string | null;
}

export function parseSwitchboardCommand(raw: string): SwitchboardCommand {
  const text = raw.trim();
  if (/^\/threads\b/i.test(text)) return { kind: "threads" };
  if (/^\/status\b/i.test(text)) return { kind: "status" };
  const newMatch = text.match(/^\/new(?:\s+(.+))?$/i);
  if (newMatch) return { kind: "new", title: newMatch[1]?.trim() || undefined };
  const swMatch = text.match(/^\/switch\s+(.+)$/i);
  if (swMatch) return { kind: "switch", query: swMatch[1]!.trim() };
  return { kind: "message", text };
}

export function matchSession(sessions: SessionSummary[], query: string): SessionSummary | null {
  const q = query.trim();
  if (!q || sessions.length === 0) return null;
  // 1-based index match (e.g. "/switch 1")
  if (/^\d+$/.test(q)) {
    const idx = Number(q) - 1;
    if (idx >= 0 && idx < sessions.length) return sessions[idx]!;
    return null;
  }
  const lower = q.toLowerCase();
  // Exact or prefix session ID match
  const byId = sessions.find((s) => s.id.toLowerCase().startsWith(lower));
  if (byId) return byId;
  // Case-insensitive substring match on session name
  const byName = sessions.find((s) => (s.name || "").toLowerCase().includes(lower));
  if (byName) return byName;
  return null;
}

export function formatThreadsList(sessions: SessionSummary[], activeId: string): string {
  if (sessions.length === 0) return "No recent my.ax threads found.";
  return sessions
    .slice(0, 6)
    .map((s, i) => {
      const mark = s.id === activeId ? "*" : " ";
      const name = (s.name || "Untitled").slice(0, 36);
      return `${mark}${i + 1}. ${name} (${s.id.slice(0, 8)})`;
    })
    .join("\n") + "\nReply /switch <num|name|id> or /new";
}
