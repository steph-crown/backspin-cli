import type { Context } from "../../context.js";
import { loadSession } from "../../context.js";
import { renderTable } from "../../output.js";
import { findEndpoint } from "../endpointLookup.js";

export interface EventsListOptions {
  endpoint?: string;
  type?: string;
  limit?: number;
  json?: boolean;
  apiUrl?: string;
}

export async function runEventsList(options: EventsListOptions, ctx: Context): Promise<void> {
  const { client } = await loadSession(ctx, options.apiUrl);
  const endpointId = options.endpoint ? (await findEndpoint(client, options.endpoint)).id : undefined;
  const events = await client.events({ endpointId, eventType: options.type, limit: options.limit });
  if (options.json) {
    ctx.stdout(JSON.stringify(events, null, 2));
    return;
  }
  if (events.length === 0) {
    ctx.stdout("No events found.");
    return;
  }
  ctx.stdout(
    renderTable(
      ["ID", "RECEIVED", "METHOD", "TYPE", "SIGNATURE", "DELIVERY"],
      events.map((e) => [e.id, e.receivedAt, e.method, e.eventType ?? "-", e.signatureStatus.toLowerCase(), (e.overallState ?? "-").toLowerCase()]),
    ),
  );
}
