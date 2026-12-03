import { hostname } from "node:os";
import { CliError } from "../errors.js";
import type { Context } from "../context.js";
import { loadSession } from "../context.js";
import { eventTypeFromBody, formatDeliveryLine } from "../output.js";
import { runConnection, type ConnectionOptions, type ConnectionStatus } from "../ws/client.js";
import { forwardDelivery, resolveTarget } from "../ws/forwarder.js";
import type { AckResult, DeliverFrame } from "../ws/protocol.js";
import { findEndpoint } from "./endpointLookup.js";

export interface ListenOptions {
  endpoint: string;
  forwardTo?: string;
  path?: string;
  once?: boolean;
  forward: boolean;
  maxInFlight?: number;
  allowMultiple?: boolean;
  destinationName?: string;
  timeoutMs?: number;
  apiUrl?: string;
  signal?: AbortSignal;
  connection?: Partial<Pick<ConnectionOptions, "backoff" | "idleTimeoutMs">>;
}

export async function runListen(options: ListenOptions, ctx: Context): Promise<void> {
  if (options.forward && !options.forwardTo) {
    throw new CliError("--forward-to <url> is required (or pass --no-forward to only print deliveries).");
  }
  const target = options.forward && options.forwardTo ? resolveTarget(options.forwardTo, options.path) : null;

  const { client, credentials, apiUrl } = await loadSession(ctx, options.apiUrl);
  const endpoint = await findEndpoint(client, options.endpoint);
  const route = await client.ensureRoute({
    endpointId: endpoint.id,
    destinationName: options.destinationName ?? ctx.hostname() ?? hostname(),
    ...(options.path ? { path: options.path } : {}),
  });

  ctx.stdout(`Endpoint ${endpoint.name} (${endpoint.provider.toLowerCase()})  ${endpoint.url}`);
  ctx.stdout(target ? `Forwarding to ${target}` : "Printing deliveries only (--no-forward); every delivery is acknowledged with 200.");

  await runConnection({
    apiUrl,
    apiKey: credentials.apiKey,
    destinationIds: [route.destinationId],
    maxInFlight: options.maxInFlight ?? 5,
    cliVersion: ctx.version,
    host: ctx.hostname(),
    allowMultiple: options.allowMultiple ?? false,
    once: options.once,
    signal: options.signal,
    ...options.connection,
    onStatus: (status) => report(status, ctx),
    onDeliver: async (frame) => {
      const result = target
        ? await forwardDelivery(frame, { target, timeoutMs: options.timeoutMs, fetchImpl: ctx.fetchImpl })
        : acknowledgedWithoutForwarding();
      ctx.stdout(
        formatDeliveryLine(
          {
            time: ctx.now(),
            provider: endpoint.provider,
            eventType: eventTypeFromBody(frame.body),
            method: frame.method,
            targetPath: target ? pathOf(target, frame) : frame.path,
            status: result.status,
            durationMs: result.durationMs,
            errorType: result.errorType,
          },
          ctx.paint,
        ),
      );
      return result;
    },
  });
  if (options.signal?.aborted) ctx.stdout("Disconnected.");
}

function acknowledgedWithoutForwarding(): AckResult {
  return { ok: true, status: 200, headers: {}, body: "", durationMs: 0 };
}

function pathOf(target: string, frame: DeliverFrame): string {
  const url = new URL(target);
  return url.pathname + (frame.query ? `?${frame.query}` : url.search);
}

function report(status: ConnectionStatus, ctx: Context): void {
  if (status.kind === "connected") ctx.stdout(ctx.paint.green("Connected. Waiting for events... (Ctrl+C to stop)"));
  if (status.kind === "reconnecting") {
    ctx.stderr(ctx.paint.yellow(`Connection lost (${status.reason}). Reconnecting in ${(status.delayMs / 1000).toFixed(1)}s (attempt ${status.attempt})...`));
  }
}
