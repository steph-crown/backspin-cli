export interface DeliverFrame {
  type: "deliver";
  deliveryId: string;
  /** 1-based: the server counts an attempt when it hands the delivery out. */
  attemptNo: number;
  eventId: string;
  method: string;
  path: string;
  query: string | null;
  /** The server sends the headers as a JSON-encoded string. */
  headers: string | null;
  contentType: string | null;
  body: string;
}

export interface AckResult {
  ok: boolean;
  status: number | null;
  headers: Record<string, string>;
  body: string;
  durationMs: number;
  errorType?: string;
}

export type ServerFrame =
  | { type: "hello"; protocol: number }
  | { type: "subscribed"; sessionId: string; destinations: string[] }
  | { type: "heartbeat" }
  | { type: "pong" }
  | { type: "error"; code: string }
  | DeliverFrame;

export function parseFrame(text: string): ServerFrame | null {
  try {
    const frame = JSON.parse(text) as { type?: unknown };
    return typeof frame.type === "string" ? (frame as ServerFrame) : null;
  } catch {
    return null;
  }
}

export function ackFrame(deliveryId: string, result: AckResult): string {
  return JSON.stringify({
    type: "ack",
    deliveryId,
    ok: result.ok,
    status: result.status,
    headers: result.headers,
    body: result.body,
    durationMs: result.durationMs,
    errorType: result.errorType ?? null,
  });
}

export function nackFrame(deliveryId: string): string {
  return JSON.stringify({ type: "nack", deliveryId });
}
