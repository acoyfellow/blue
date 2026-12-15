// Natural, varied status pings for requests that take >10s of thinking/tooling.
export const SLOW_ACK_MESSAGES = [
  "Still on it — chewing through this now.",
  "Taking a few extra seconds on this one, hang tight.",
  "Working on it — almost ready with the answer.",
  "Digging in now, will drop the result shortly.",
  "Running the checks on this — give me a few more seconds.",
  "Still crunching — back in a moment.",
  "Checking everything live — almost there.",
  "Deep in the weeds on this one, back shortly.",
] as const;

export function pickSlowAck(lastIndex?: number, rand: () => number = Math.random): { text: string; index: number } {
  const n = SLOW_ACK_MESSAGES.length;
  let idx = Math.floor(rand() * n) % n;
  if (lastIndex !== undefined && n > 1 && idx === lastIndex) {
    idx = (idx + 1) % n;
  }
  return { text: SLOW_ACK_MESSAGES[idx], index: idx };
}
