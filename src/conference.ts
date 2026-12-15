// Zero-extra-Apple-ID Multi-Agent Conference Roster for 1:1 SMS & Voice threads.
// Supports: /join <agent>, /drop <agent>, /roster, and @<agent> direct addressing.

export interface ConferenceState {
  host: string;
  participants: string[];
}

export type ConferenceCommand =
  | { kind: "join"; agent: string }
  | { kind: "drop"; agent: string }
  | { kind: "roster" }
  | { kind: "addressed"; agent: string; body: string }
  | { kind: "broadcast"; body: string };

export function normalizeAgentName(raw: string): string {
  return raw.trim().toLowerCase().replace(/^@+/, "").replace(/[^a-z0-9_-]/g, "");
}

export function parseConferenceCommand(text: string, state: ConferenceState): ConferenceCommand {
  const s = text.trim();
  const joinM = s.match(/^\/join\s+([@a-z0-9_-]+)$/i) || s.match(/^pull\s+([a-z0-9_-]+)\s+in(?:to\s+(?:the\s+)?(?:chat|call|thread))?$/i);
  if (joinM) return { kind: "join", agent: normalizeAgentName(joinM[1]) };

  const dropM = s.match(/^\/(?:drop|leave|remove)\s+([@a-z0-9_-]+)$/i) || s.match(/^(?:drop|dismiss)\s+([a-z0-9_-]+)$/i);
  if (dropM) return { kind: "drop", agent: normalizeAgentName(dropM[1]) };

  if (/^\/(roster|who)$/i.test(s)) return { kind: "roster" };

  const addrM = s.match(/^@([a-z0-9_-]+)[:,]?\s+(.+)$/is);
  if (addrM) {
    const target = normalizeAgentName(addrM[1]);
    if (target === state.host || state.participants.includes(target)) {
      return { kind: "addressed", agent: target, body: addrM[2].trim() };
    }
  }

  return { kind: "broadcast", body: s };
}

export function applyConferenceMutation(
  state: ConferenceState,
  cmd: Extract<ConferenceCommand, { kind: "join" | "drop" | "roster" }>,
): { next: ConferenceState; reply: string } {
  if (cmd.kind === "roster") {
    const all = [state.host, ...state.participants];
    return {
      next: state,
      reply: `In this room: ${all.map((a) => (a === state.host ? `${a} (host)` : a)).join(", ")}.\nUse /join <name>, /drop <name>, or @<name> <msg>.`,
    };
  }
  if (cmd.kind === "join") {
    if (!cmd.agent || cmd.agent === state.host) {
      return { next: state, reply: `${state.host} is already hosting this room.` };
    }
    if (state.participants.includes(cmd.agent)) {
      return { next: state, reply: `[${cmd.agent}] is already in this room.` };
    }
    const next: ConferenceState = { ...state, participants: [...state.participants, cmd.agent] };
    return {
      next,
      reply: `Joined [${cmd.agent}] into this thread (no extra Apple ID needed).\nAddress directly with "@${cmd.agent} ..." or dismiss with "/drop ${cmd.agent}".`,
    };
  }
  // drop
  if (!state.participants.includes(cmd.agent)) {
    return { next: state, reply: `[${cmd.agent}] is not currently in this room.` };
  }
  const next: ConferenceState = { ...state, participants: state.participants.filter((p) => p !== cmd.agent) };
  return { next, reply: `Dropped [${cmd.agent}] from this thread.` };
}
