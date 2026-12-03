import type { Context } from "../context.js";
import { loadSession } from "../context.js";

export async function runReplay(eventId: string, options: { destination?: string; apiUrl?: string }, ctx: Context): Promise<void> {
  const { client } = await loadSession(ctx, options.apiUrl);
  const result = await client.replay(eventId, options.destination);
  ctx.stdout(
    result.deliveriesQueued === 0
      ? `Nothing was queued: event ${eventId} has no active routes${options.destination ? " to that destination" : ""}.`
      : `Queued ${result.deliveriesQueued} ${result.deliveriesQueued === 1 ? "delivery" : "deliveries"} for event ${eventId}.`,
  );
}
