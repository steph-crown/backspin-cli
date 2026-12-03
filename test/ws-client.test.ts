import { afterEach, describe, expect, it } from "vitest";
import type { WebSocket } from "ws";
import { CliError } from "../src/errors.js";
import { runConnection, websocketUrl, type ConnectionOptions, type ConnectionStatus } from "../src/ws/client.js";
import type { DeliverFrame } from "../src/ws/protocol.js";
import { fakeSocketServer, waitFor, type FakeSocketServer } from "./helpers.js";

const deliver: DeliverFrame = {
  type: "deliver",
  deliveryId: "delivery-1",
  attemptNo: 0,
  eventId: "event-1",
  method: "POST",
  path: "/hook/ep",
  query: null,
  headers: "{}",
  contentType: "application/json",
  body: '{"a":1}',
};

let server: FakeSocketServer;
afterEach(async () => {
  await server?.close();
});

function options(overrides: Partial<ConnectionOptions> = {}): ConnectionOptions {
  return {
    apiUrl: server.url,
    apiKey: "hr_live_key",
    destinationIds: ["dest-1"],
    maxInFlight: 3,
    cliVersion: "1.0.0",
    host: "laptop",
    allowMultiple: false,
    onDeliver: async () => ({ ok: true, status: 200, headers: {}, body: "ok", durationMs: 1 }),
    backoff: { baseMs: 5, maxMs: 20, random: () => 0.999 },
    ...overrides,
  };
}

/** A server that behaves like the real gateway: hello, then subscribed after subscribe. */
function gateway(onMessage?: (socket: WebSocket, frame: Record<string, unknown>) => void) {
  const received: Record<string, unknown>[] = [];
  const headers: (string | undefined)[] = [];
  server.wss.on("connection", (socket, request) => {
    headers.push(request.headers.authorization);
    socket.send(JSON.stringify({ type: "hello", protocol: 1 }));
    socket.on("message", (data) => {
      const frame = JSON.parse(data.toString()) as Record<string, unknown>;
      received.push(frame);
      if (frame.type === "subscribe") socket.send(JSON.stringify({ type: "subscribed", sessionId: "s1", destinations: frame.destinations }));
      onMessage?.(socket, frame);
    });
  });
  return { received, headers };
}

describe("websocketUrl", () => {
  it("swaps the scheme and appends the connect path", () => {
    expect(websocketUrl("http://localhost:8080/")).toBe("ws://localhost:8080/cli/v1/connect");
    expect(websocketUrl("https://api.hookrelay.dev")).toBe("wss://api.hookrelay.dev/cli/v1/connect");
  });
});

describe("runConnection", () => {
  it("authenticates, subscribes, acknowledges deliveries and stops after the first success with --once", async () => {
    server = await fakeSocketServer();
    const { received, headers } = gateway((socket, frame) => {
      if (frame.type === "subscribe") socket.send(JSON.stringify(deliver));
    });

    await runConnection(options({ once: true }));

    expect(headers[0]).toBe("Bearer hr_live_key");
    expect(received[0]).toEqual({ type: "subscribe", destinations: ["dest-1"], maxInFlight: 3, cliVersion: "1.0.0", host: "laptop", allowMultiple: false });
    const ack = received.find((f) => f.type === "ack")!;
    expect(ack).toMatchObject({ deliveryId: "delivery-1", ok: true, status: 200, body: "ok", durationMs: 1, errorType: null });
  });

  it("does not stop on a failed delivery under --once", async () => {
    server = await fakeSocketServer();
    const { received } = gateway((socket, frame) => {
      if (frame.type === "subscribe") socket.send(JSON.stringify(deliver));
    });
    const controller = new AbortController();
    const running = runConnection(options({
      once: true,
      signal: controller.signal,
      onDeliver: async () => ({ ok: false, status: 500, headers: {}, body: "", durationMs: 1 }),
    }));

    await waitFor(() => received.find((f) => f.type === "ack"));
    controller.abort();
    await running;
    expect(received.find((f) => f.type === "ack")).toMatchObject({ ok: false, status: 500 });
  });

  it("hands a delivery back with nack when the handler throws", async () => {
    server = await fakeSocketServer();
    const { received } = gateway((socket, frame) => {
      if (frame.type === "subscribe") socket.send(JSON.stringify(deliver));
    });
    const controller = new AbortController();
    const running = runConnection(options({ signal: controller.signal, onDeliver: async () => { throw new Error("boom"); } }));

    await waitFor(() => received.find((f) => f.type === "nack"));
    controller.abort();
    await running;
    expect(received.find((f) => f.type === "nack")).toEqual({ type: "nack", deliveryId: "delivery-1" });
  });

  it("reconnects with backoff after a drop and subscribes again", async () => {
    server = await fakeSocketServer();
    let connections = 0;
    const { received } = gateway((socket, frame) => {
      if (frame.type === "subscribe" && ++connections === 1) setTimeout(() => socket.terminate(), 20);
    });
    const statuses: ConnectionStatus[] = [];
    const controller = new AbortController();
    const running = runConnection(options({ signal: controller.signal, onStatus: (s) => statuses.push(s) }));

    await waitFor(() => received.filter((f) => f.type === "subscribe").length >= 2);
    controller.abort();
    await running;

    const reconnecting = statuses.find((s) => s.kind === "reconnecting");
    expect(reconnecting).toMatchObject({ kind: "reconnecting", attempt: 1 });
    expect(statuses.filter((s) => s.kind === "connected").length).toBeGreaterThanOrEqual(2);
  });

  it("reconnects immediately when the server says it is shutting down", async () => {
    server = await fakeSocketServer();
    let connections = 0;
    const { received } = gateway((socket, frame) => {
      if (frame.type === "subscribe" && ++connections === 1) socket.close(1001, "server_shutting_down");
    });
    const statuses: ConnectionStatus[] = [];
    const controller = new AbortController();
    const running = runConnection(options({ signal: controller.signal, onStatus: (s) => statuses.push(s), backoff: { baseMs: 60_000, maxMs: 60_000, random: () => 0.99 } }));

    await waitFor(() => received.filter((f) => f.type === "subscribe").length >= 2);
    controller.abort();
    await running;
    expect(statuses.find((s) => s.kind === "reconnecting")).toMatchObject({ delayMs: 0, reason: "the server is restarting" });
  });

  it("gives up on errors that retrying cannot fix", async () => {
    server = await fakeSocketServer();
    gateway((socket, frame) => {
      if (frame.type === "subscribe") {
        socket.send(JSON.stringify({ type: "error", code: "session_conflict" }));
        socket.close(1008, "session_conflict");
      }
    });
    const failure = await runConnection(options()).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(CliError);
    expect((failure as Error).message).toMatch(/Another `hookrelay listen` session/);
  });

  it("treats a session conflict as fatal on the first connection but keeps retrying once it had been connected", async () => {
    server = await fakeSocketServer();
    let connections = 0;
    const { received } = gateway((socket, frame) => {
      if (frame.type !== "subscribe") return;
      connections += 1;
      if (connections === 1) setTimeout(() => socket.terminate(), 20);
      if (connections === 2) {
        socket.send(JSON.stringify({ type: "error", code: "session_conflict" }));
        socket.close(1008, "session_conflict");
      }
    });
    const statuses: ConnectionStatus[] = [];
    const controller = new AbortController();
    const running = runConnection(options({ signal: controller.signal, onStatus: (s) => statuses.push(s) }));

    await waitFor(() => connections >= 3);
    await waitFor(() => statuses.filter((s) => s.kind === "connected").length >= 2);
    controller.abort();
    await expect(running).resolves.toBeUndefined();
    expect(statuses.some((s) => s.kind === "reconnecting" && s.reason.includes("previous session"))).toBe(true);
    expect(received.filter((f) => f.type === "subscribe")).toHaveLength(3);
  });

  it("gives up when the server closes with unauthorized", async () => {
    server = await fakeSocketServer();
    server.wss.on("connection", (socket) => socket.close(1008, "unauthorized"));
    await expect(runConnection(options())).rejects.toThrow(/hookrelay login/);
  });

  it("gives up when the handshake itself is rejected with 401", async () => {
    server = await fakeSocketServer({ verifyClient: (_info, done) => done(false, 401, "Unauthorized") });
    await expect(runConnection(options())).rejects.toThrow(/rejected this API key/);
  });

  it("reconnects when the server goes silent for longer than the idle timeout", async () => {
    server = await fakeSocketServer();
    let connections = 0;
    server.wss.on("connection", (socket) => {
      connections += 1;
      socket.send(JSON.stringify({ type: "hello", protocol: 1 }));
    });
    const controller = new AbortController();
    const running = runConnection(options({ signal: controller.signal, idleTimeoutMs: 80 }));

    await waitFor(() => connections >= 2);
    controller.abort();
    await running;
    expect(connections).toBeGreaterThanOrEqual(2);
  });

  it("stops cleanly when aborted while connected", async () => {
    server = await fakeSocketServer();
    const { received } = gateway();
    const controller = new AbortController();
    const running = runConnection(options({ signal: controller.signal }));

    await waitFor(() => received.find((f) => f.type === "subscribe"));
    controller.abort();
    await expect(running).resolves.toBeUndefined();
  });
});
