import WebSocket from "ws";
import { CliError } from "../errors.js";
import { fullJitterDelay, type BackoffOptions } from "./backoff.js";
import { ackFrame, nackFrame, parseFrame, type AckResult, type DeliverFrame } from "./protocol.js";

export type ConnectionStatus =
  | { kind: "connecting" }
  | { kind: "connected"; sessionId: string }
  | { kind: "reconnecting"; attempt: number; delayMs: number; reason: string };

export interface ConnectionOptions {
  apiUrl: string;
  apiKey: string;
  destinationIds: string[];
  maxInFlight: number;
  cliVersion: string;
  host: string;
  allowMultiple: boolean;
  /** Returns the result to acknowledge, or "nack" to hand the delivery back to the server untouched. */
  onDeliver: (frame: DeliverFrame) => Promise<AckResult | "nack">;
  onStatus?: (status: ConnectionStatus) => void;
  /** Resolve after the first successful acknowledgement. */
  once?: boolean;
  signal?: AbortSignal;
  backoff?: BackoffOptions;
  idleTimeoutMs?: number;
}

type Outcome =
  | { kind: "retry"; reason: string; immediate: boolean; connected: boolean }
  | { kind: "done" };

const FATAL_CLOSE_REASONS: Record<string, string> = {
  unauthorized: "The server rejected this API key. Run `hookrelay login` again.",
  missing_authorization: "The server did not receive an API key. Run `hookrelay login` again.",
  no_destinations: "The server received no destinations to subscribe to.",
  session_conflict:
    "Another `hookrelay listen` session is already connected to this destination. Stop it, or pass --allow-multiple.",
};

export function websocketUrl(apiUrl: string): string {
  return apiUrl.replace(/\/+$/, "").replace(/^http/i, "ws") + "/cli/v1/connect";
}

/**
 * Keeps one subscribed connection alive: reconnects with exponential backoff and full jitter,
 * reconnects immediately when the server announces a graceful shutdown, and fails fast on errors
 * that retrying cannot fix.
 */
export async function runConnection(options: ConnectionOptions): Promise<void> {
  let attempt = 0;
  let hasConnected = false;
  for (;;) {
    if (options.signal?.aborted) return;
    options.onStatus?.({ kind: "connecting" });
    const outcome = await connectOnce(options, hasConnected);
    if (outcome.kind === "done") return;
    if (outcome.connected) {
      attempt = 0;
      hasConnected = true;
    }
    const delayMs = outcome.immediate ? 0 : fullJitterDelay(attempt, options.backoff);
    options.onStatus?.({ kind: "reconnecting", attempt: attempt + 1, delayMs, reason: outcome.reason });
    attempt += 1;
    if (!(await sleepUnlessAborted(delayMs, options.signal))) return;
  }
}

function sleepUnlessAborted(ms: number, signal?: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve(false);
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve(true);
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function connectOnce(options: ConnectionOptions, reconnecting: boolean): Promise<Outcome> {
  return new Promise<Outcome>((resolve, reject) => {
    const socket = new WebSocket(websocketUrl(options.apiUrl), {
      headers: { Authorization: `Bearer ${options.apiKey}` },
      handshakeTimeout: 10_000,
    });
    const idleTimeoutMs = options.idleTimeoutMs ?? 60_000;
    // After we were connected once, a "session conflict" is our own previous session still lingering on the server.
    const fatalMessage = (code: string): string | undefined =>
      code === "session_conflict" && reconnecting ? undefined : FATAL_CLOSE_REASONS[code];
    let connected = false;
    let finished = false;
    let fatal: Error | null = null;
    let closingByUs = false;
    let staleSession = false;
    let idleTimer: NodeJS.Timeout | undefined;
    let closeTimer: NodeJS.Timeout | undefined;

    const finish = (outcome: Outcome | Error) => {
      if (finished) return;
      finished = true;
      clearTimeout(idleTimer);
      clearTimeout(closeTimer);
      options.signal?.removeEventListener("abort", onAbort);
      if (outcome instanceof Error) reject(outcome);
      else resolve(outcome);
    };
    const resetIdle = () => {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => socket.terminate(), idleTimeoutMs);
    };
    // Wait for the close handshake so frames queued just before it (the last ack) reach the server first.
    const closeGracefully = (reason: string) => {
      if (closingByUs || finished) return;
      closingByUs = true;
      closeTimer = setTimeout(() => socket.terminate(), 2000);
      socket.close(1000, reason);
    };
    const onAbort = () => closeGracefully("client_exit");
    options.signal?.addEventListener("abort", onAbort, { once: true });

    socket.on("unexpected-response", (_request, response) => {
      response.resume();
      if (response.statusCode === 401 || response.statusCode === 403) {
        finish(new CliError("The server rejected this API key. Run `hookrelay login` again."));
      } else {
        finish({ kind: "retry", reason: `handshake failed with HTTP ${response.statusCode}`, immediate: false, connected });
      }
      socket.terminate();
    });

    socket.on("message", (data) => {
      resetIdle();
      const frame = parseFrame(data.toString());
      if (!frame) return;
      switch (frame.type) {
        case "hello":
          socket.send(
            JSON.stringify({
              type: "subscribe",
              destinations: options.destinationIds,
              maxInFlight: options.maxInFlight,
              cliVersion: options.cliVersion,
              host: options.host,
              allowMultiple: options.allowMultiple,
            }),
          );
          break;
        case "subscribed":
          connected = true;
          options.onStatus?.({ kind: "connected", sessionId: frame.sessionId });
          break;
        case "error": {
          const message = fatalMessage(frame.code);
          if (message) fatal = new CliError(message);
          else if (frame.code === "session_conflict") staleSession = true;
          break;
        }
        case "deliver":
          void handleDelivery(socket, frame, options, () => closeGracefully("once"));
          break;
        default:
          break;
      }
    });

    socket.on("open", resetIdle);
    socket.on("error", () => {
      // the close event follows and decides what to do
    });
    socket.on("close", (code, reasonBuffer) => {
      const reason = reasonBuffer.toString();
      if (fatal) return finish(fatal);
      if (closingByUs) return finish({ kind: "done" });
      const message = fatalMessage(reason);
      if (message) return finish(new CliError(message));
      if (staleSession || reason === "session_conflict") {
        return finish({ kind: "retry", reason: "the server still holds your previous session", immediate: false, connected });
      }
      if (reason === "server_shutting_down") {
        return finish({ kind: "retry", reason: "the server is restarting", immediate: true, connected });
      }
      finish({ kind: "retry", reason: reason || `connection closed (${code})`, immediate: false, connected });
    });
  });
}

async function handleDelivery(socket: WebSocket, frame: DeliverFrame, options: ConnectionOptions, onceDone: () => void): Promise<void> {
  let result: AckResult | "nack";
  try {
    result = await options.onDeliver(frame);
  } catch {
    result = "nack";
  }
  if (socket.readyState !== WebSocket.OPEN) return;
  if (result === "nack") {
    socket.send(nackFrame(frame.deliveryId));
    return;
  }
  socket.send(ackFrame(frame.deliveryId, result));
  if (options.once && result.ok) onceDone();
}
