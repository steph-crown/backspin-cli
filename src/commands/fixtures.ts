import type { Context } from "../context.js";
import { loadSession } from "../context.js";
import { renderTable } from "../output.js";

export interface FixturesSendOptions {
  bookmark: string;
  destination?: string;
  wait?: boolean;
  apiUrl?: string;
}

export async function runFixturesSend(options: FixturesSendOptions, ctx: Context): Promise<void> {
  const { client } = await loadSession(ctx, options.apiUrl);
  const result = await client.sendBookmark(options.bookmark, { destinationId: options.destination, wait: options.wait });
  ctx.stdout(`Sent bookmark ${options.bookmark} as event ${result.eventId} (${result.deliveriesQueued} deliveries queued).`);
  if (result.deliveries.length > 0) {
    ctx.stdout(renderTable(["DELIVERY", "DESTINATION", "STATE", "ATTEMPTS"], result.deliveries.map((d) => [d.id, d.destinationId, d.state.toLowerCase(), String(d.attemptCount)])));
  }
}
