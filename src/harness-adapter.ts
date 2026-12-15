// Universal Harness Adapter for acoyfellow/blue:
// Routes inbound iMessages to ANY external brain with zero lock-in:
//   1. BLUE_SMS_WEBHOOK_URL -> HTTP POST { from, text, rowid } -> expects { reply }
//   2. BLUE_SMS_CMD         -> spawns any CLI (e.g. "claude -p", "pi", "codex") with text
//   3. mode: "demo"         -> zero-API-key instant echo for 60s onboarding

export interface HarnessRequest {
  from: string;
  text: string;
  rowid: number;
}

export interface HarnessResponse {
  ok: boolean;
  mode: "webhook" | "cmd" | "demo";
  reply: string;
}

export function resolveHarnessMode(env: Record<string, string | undefined> = process.env): "webhook" | "cmd" | "demo" {
  if (env.BLUE_SMS_WEBHOOK_URL) return "webhook";
  if (env.BLUE_SMS_CMD) return "cmd";
  return "demo";
}

export async function dispatchToHarness(
  req: HarnessRequest,
  env: Record<string, string | undefined> = process.env,
): Promise<HarnessResponse> {
  const mode = resolveHarnessMode(env);

  if (mode === "demo") {
    return {
      ok: true,
      mode: "demo",
      reply: `Blue demo connected! Received: "${req.text.slice(0, 120)}". Set BLUE_SMS_CMD or BLUE_SMS_WEBHOOK_URL to connect your AI brain.`,
    };
  }

  if (mode === "webhook") {
    const res = await fetch(env.BLUE_SMS_WEBHOOK_URL!, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(req),
    });
    if (!res.ok) return { ok: false, mode: "webhook", reply: `Webhook error (${res.status})` };
    const data = (await res.json().catch(() => ({}))) as { reply?: string };
    return { ok: true, mode: "webhook", reply: data.reply || "" };
  }

  // CLI command adapter (e.g. BLUE_SMS_CMD="claude -p")
  const parts = env.BLUE_SMS_CMD!.trim().split(/\s+/);
  const proc = Bun.spawnSync([...parts, req.text], { stdout: "pipe", stderr: "pipe" });
  const out = new TextDecoder().decode(proc.stdout).trim();
  return { ok: proc.exitCode === 0, mode: "cmd", reply: out };
}
