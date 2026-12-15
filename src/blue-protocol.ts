// GP-29: Universal "Blue Protocol" (blue/v1) wire contract for any AI harness.
export const BLUE_PROTOCOL_VERSION = "blue/v1" as const;

export type BlueEnvelope =
  | { version: typeof BLUE_PROTOCOL_VERSION; kind: "inbound_message"; from: string; text: string; rowid: number; attachments?: string[] }
  | { version: typeof BLUE_PROTOCOL_VERSION; kind: "inbound_tapback"; from: string; reaction: string; targetGuid: string }
  | { version: typeof BLUE_PROTOCOL_VERSION; kind: "outbound_reply"; to: string; text: string; effect?: string; replyToGuid?: string }
  | { version: typeof BLUE_PROTOCOL_VERSION; kind: "proactive_whisper"; text: string; chime?: boolean };

export function createBlueEnvelope<T extends Omit<BlueEnvelope, "version">>(payload: T): T & { version: typeof BLUE_PROTOCOL_VERSION } {
  return { version: BLUE_PROTOCOL_VERSION, ...payload };
}
