import type { FetchLike } from "../api/client.js";
import type { AckResult, DeliverFrame } from "./protocol.js";

const DROPPED_REQUEST_HEADERS = new Set([
  "host",
  "content-length",
  "connection",
  "keep-alive",
  "transfer-encoding",
  "upgrade",
  "te",
  "trailer",
  "proxy-authorization",
  "proxy-connection",
]);
const MAX_RESPONSE_BODY = 65_536;

export interface ForwardOptions {
  /** Absolute URL events are sent to. */
  target: string;
  timeoutMs?: number;
  fetchImpl?: FetchLike;
}

/** Turns `localhost:3000` into `http://localhost:3000` and joins an optional path. */
export function resolveTarget(forwardTo: string, path?: string): string {
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(forwardTo) ? forwardTo : `http://${forwardTo}`;
  const url = new URL(withScheme);
  if (path && (url.pathname === "" || url.pathname === "/")) {
    url.pathname = path.startsWith("/") ? path : `/${path}`;
  }
  return url.toString();
}

export function requestHeaders(frame: DeliverFrame): Record<string, string> {
  const headers: Record<string, string> = {};
  if (frame.headers) {
    try {
      const parsed = JSON.parse(frame.headers) as Record<string, unknown>;
      for (const [name, value] of Object.entries(parsed)) {
        const lower = name.toLowerCase();
        if (DROPPED_REQUEST_HEADERS.has(lower) || value === null || value === undefined) continue;
        headers[lower] = Array.isArray(value) ? value.join(", ") : String(value);
      }
    } catch {
      // unparsable headers are simply not forwarded
    }
  }
  if (!headers["content-type"] && frame.contentType) headers["content-type"] = frame.contentType;
  headers["x-backspin-event-id"] = frame.eventId;
  headers["x-backspin-delivery-id"] = frame.deliveryId;
  headers["x-backspin-attempt"] = String(Math.max(1, frame.attemptNo));
  // the former name, kept so a local handler that reads these keeps working
  headers["x-hookrelay-event-id"] = frame.eventId;
  headers["x-hookrelay-delivery-id"] = frame.deliveryId;
  headers["x-hookrelay-attempt"] = String(Math.max(1, frame.attemptNo));
  return headers;
}

function withQuery(target: string, query: string | null): string {
  if (!query) return target;
  const url = new URL(target);
  url.search = url.search ? `${url.search}&${query}` : `?${query}`;
  return url.toString();
}

/** Sends the delivery to the local server using the original method, headers and exact body bytes. */
export async function forwardDelivery(frame: DeliverFrame, options: ForwardOptions): Promise<AckResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const started = performance.now();
  const method = frame.method.toUpperCase();
  const hasBody = method !== "GET" && method !== "HEAD";

  try {
    const response = await fetchImpl(withQuery(options.target, frame.query), {
      method,
      headers: requestHeaders(frame),
      body: hasBody ? Buffer.from(frame.body, "utf8") : undefined,
      redirect: "manual",
      signal: AbortSignal.timeout(options.timeoutMs ?? 30_000),
    });
    const text = await response.text();
    return {
      ok: response.status >= 200 && response.status < 300,
      status: response.status,
      headers: Object.fromEntries(response.headers.entries()),
      body: text.length > MAX_RESPONSE_BODY ? text.slice(0, MAX_RESPONSE_BODY) : text,
      durationMs: Math.round(performance.now() - started),
    };
  } catch (error) {
    return {
      ok: false,
      status: null,
      headers: {},
      body: "",
      durationMs: Math.round(performance.now() - started),
      errorType: classify(error),
    };
  }
}

function classify(error: unknown): string {
  const name = (error as Error).name;
  if (name === "TimeoutError" || name === "AbortError") return "timeout";
  const code = (error as { cause?: { code?: string } }).cause?.code;
  if (code === "ECONNREFUSED") return "connection_refused";
  if (code === "ENOTFOUND") return "dns_error";
  if (code === "ECONNRESET") return "connection_reset";
  return "network_error";
}
