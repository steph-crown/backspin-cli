import type { Context } from "../../context.js";
import { loadSession } from "../../context.js";
import { prettyBody } from "../../output.js";

export async function runEventsShow(id: string, options: { json?: boolean; apiUrl?: string }, ctx: Context): Promise<void> {
  const { client } = await loadSession(ctx, options.apiUrl);
  const event = await client.event(id);
  if (options.json) {
    ctx.stdout(JSON.stringify(event, null, 2));
    return;
  }
  ctx.stdout(`${event.method} ${event.path}${event.query ? `?${event.query}` : ""}`);
  ctx.stdout(`Event      ${event.id}`);
  ctx.stdout(`Received   ${event.receivedAt}`);
  ctx.stdout(`Type       ${event.eventType ?? "-"}`);
  ctx.stdout(`Signature  ${event.signatureStatus.toLowerCase()}${event.isDuplicate ? "  (duplicate)" : ""}`);
  ctx.stdout(`Size       ${event.sizeBytes} bytes${event.sourceIp ? `  from ${event.sourceIp}` : ""}`);
  ctx.stdout("");
  ctx.stdout("Headers");
  for (const [name, value] of Object.entries(event.headers)) ctx.stdout(`  ${name}: ${String(value)}`);
  ctx.stdout("");
  ctx.stdout("Body (sanitized view)");
  ctx.stdout(prettyBody(event.body) || "  (empty)");
}
