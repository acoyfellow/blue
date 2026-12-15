// Ambient Blue State Machine:
//   - "standby" (Quiet Ambient): ignores unaddressed chatter, listens for wake-word ("Blue, ...", "Hey Blue", or joined agent name)
//   - "active"  (45s Sticky Wake-Latch): natural open-mic back-and-forth without repeating wake-word
//   - "muted"   (Focus / Do Not Disturb): blocks proactive whispers too until "Blue, I'm back"

export type AmbientMode = "standby" | "active" | "muted";

export interface AmbientState {
  mode: AmbientMode;
  activeUntilMs: number;
  activeAgent: string;
  joinedAgents: string[];
  latchDurationMs: number;
}

export interface AmbientStepResult {
  next: AmbientState;
  action: "ignore" | "respond" | "mode_change" | "join_agent" | "leave_agent";
  targetAgent?: string;
  cleanedText?: string;
  chime?: "join" | "leave" | "whisper" | "none";
}

export function createAmbientState(latchDurationMs = 45_000): AmbientState {
  return {
    mode: "standby",
    activeUntilMs: 0,
    activeAgent: "blue",
    joinedAgents: [],
    latchDurationMs,
  };
}

export function stepAmbient(state: AmbientState, transcript: string, now = Date.now()): AmbientStepResult {
  const s = transcript.trim();
  if (!s) return { next: state, action: "ignore", chime: "none" };

  // Relax expired sticky latch back to Quiet Ambient standby
  const currentMode: AmbientMode =
    state.mode === "active" && now > state.activeUntilMs ? "standby" : state.mode;

  // Mode commands
  if (/^(?:hey\s+)?blue[,\s]+(?:standby|quiet|focus|mute)\b/i.test(s)) {
    return {
      next: { ...state, mode: "muted", activeUntilMs: 0 },
      action: "mode_change",
      chime: "none",
    };
  }
  if (/^(?:hey\s+)?blue[,\s]+(?:i'?m\s+back|resume|unmute|wake)\b/i.test(s)) {
    return {
      next: { ...state, mode: "active", activeUntilMs: now + state.latchDurationMs, activeAgent: "blue" },
      action: "mode_change",
      chime: "whisper",
    };
  }

  // Pull another agent into the FaceTime call
  const pullM = s.match(/^(?:hey\s+)?blue[,\s]+(?:pull|add|bring)\s+([a-z0-9_-]+)\s+(?:in|into)/i);
  if (pullM) {
    const agent = pullM[1].toLowerCase();
    const joinedAgents = state.joinedAgents.includes(agent)
      ? state.joinedAgents
      : [...state.joinedAgents, agent];
    return {
      next: { ...state, mode: "active", activeUntilMs: now + state.latchDurationMs, activeAgent: agent, joinedAgents },
      action: "join_agent",
      targetAgent: agent,
      chime: "join",
    };
  }

  // Dismiss an agent from the FaceTime call
  const dropM = s.match(/^(?:thanks?\s+)?([a-z0-9_-]+)[,\s]+(?:you\s+can\s+drop|drop\s+off|leave)/i);
  if (dropM) {
    const agent = dropM[1].toLowerCase();
    if (state.joinedAgents.includes(agent)) {
      return {
        next: {
          ...state,
          mode: "active",
          activeUntilMs: now + state.latchDurationMs,
          activeAgent: "blue",
          joinedAgents: state.joinedAgents.filter((a) => a !== agent),
        },
        action: "leave_agent",
        targetAgent: agent,
        chime: "leave",
      };
    }
  }

  // Check explicit wake-word for host or any joined agent
  const allAgents = ["blue", ...state.joinedAgents];
  for (const agent of allAgents) {
    const re = new RegExp(`^(?:hey\\s+)?${agent}[,:\\s]+(.+)$`, "i");
    const m = s.match(re);
    if (m) {
      return {
        next: { ...state, mode: "active", activeUntilMs: now + state.latchDurationMs, activeAgent: agent },
        action: "respond",
        targetAgent: agent,
        cleanedText: m[1].trim(),
        chime: "none",
      };
    }
  }

  // If already latched in active conversation, keep responding & refresh latch
  if (currentMode === "active") {
    return {
      next: { ...state, mode: "active", activeUntilMs: now + state.latchDurationMs },
      action: "respond",
      targetAgent: state.activeAgent,
      cleanedText: s,
      chime: "none",
    };
  }

  // Quiet Ambient standby or muted -> ignore unaddressed background speech ($0 big-LLM cost)
  return {
    next: { ...state, mode: currentMode },
    action: "ignore",
    chime: "none",
  };
}
