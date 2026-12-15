// GP-18: Event -> Retina Card -> Tapback Loop builder.
// Converts MCP Events, Mission gates, or PR review updates into a dark-mode CardRenderOptions payload.
import type { CardRenderOptions } from "./card-svg";

export type BlueEventKind = "pr_review" | "deploy_failed" | "mission_gate" | "alert";

export interface BlueEventPayload {
  kind: BlueEventKind;
  source: string;
  headline: string;
  lines: string[];
  actionable?: boolean;
}

export function buildEventCard(ev: BlueEventPayload): CardRenderOptions {
  const mode = ev.kind === "pr_review" ? "diff" : "terminal";
  const legend = ev.actionable !== false
    ? "Tapback: 👍 approve/go  •  👎 drop  •  ❓ details  •  ‼️ pin"
    : "acoyfellow/blue • event card";

  return {
    title: `${ev.source} — ${ev.headline}`,
    subtitle: legend,
    mode,
    body: ev.lines.join("\n"),
  };
}
