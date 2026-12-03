import type { EventSummary } from "../../api/types.js";
import type { Context } from "../../context.js";
import { loadSession } from "../../context.js";
import { formatTime } from "../../output.js";
import { findEndpoint } from "../endpointLookup.js";

export interface EventsTailOptions {
  endpoint?: string;
  type?: string;
  intervalSeconds?: number;
  initial?: number;
  apiUrl?: string;
  signal?: AbortSignal;
  /** Stop after this many polls (tests). */
  maxPolls?: number;
}

const SEEN_LIMIT = 2000;

/** Polls the REST endpoint for events newer than the last one printed. */
export async function runEventsTail(options: EventsTailOptions, ctx: Context): Promise<void> {
  const { client } = await loadSession(ctx, options.apiUrl);
  const endpointId = options.endpoint ? (await findEndpoint(client, options.endpoint)).id : undefined;
  const intervalMs = (options.intervalSeconds ?? 2) * 1000;
  const seen = new Set<string>();
  let lastReceivedAt: string | undefined;

  const print = (events: EventSummary[]) => {
    for (const event of [...events].reverse()) {
      if (seen.has(event.id)) continue;
      seen.add(event.id);
      if (seen.size > SEEN_LIMIT) seen.delete(seen.values().next().value as string);
      if (!lastReceivedAt || event.receivedAt > lastReceivedAt) lastReceivedAt = event.receivedAt;
      ctx.stdout(
        [
          ctx.paint.dim(formatTime(new Date(event.receivedAt))),
          event.method,
          event.eventType ?? "-",
          event.signatureStatus.toLowerCase(),
          ctx.paint.dim(event.id),
        ].join("  "),
      );
    }
  };

  print(await client.events({ endpointId, eventType: options.type, limit: options.initial ?? 10 }));

  for (let poll = 0; options.maxPolls === undefined || poll < options.maxPolls; poll++) {
    if (options.signal?.aborted) return;
    await sleepOrAbort(ctx, intervalMs, options.signal);
    if (options.signal?.aborted) return;
    print(await client.events({ endpointId, eventType: options.type, from: lastReceivedAt, limit: 100 }));
  }
}

function sleepOrAbort(ctx: Context, ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const done = () => resolve();
    signal?.addEventListener("abort", done, { once: true });
    void ctx.sleep(ms).then(() => {
      signal?.removeEventListener("abort", done);
      resolve();
    });
  });
}
