// GP-26: Opt-in-only local call recording policy (strictly OFF by default).
export function isLocalCallRecordingEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.BLUE_RECORD_CALLS === "1" || env.BLUE_RECORD_CALLS === "true";
}
