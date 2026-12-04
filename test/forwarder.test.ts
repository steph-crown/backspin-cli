import { afterEach, describe, expect, it } from "vitest";
import { forwardDelivery, requestHeaders, resolveTarget } from "../src/ws/forwarder.js";
import type { DeliverFrame } from "../src/ws/protocol.js";
import { freePort, localServer } from "./helpers.js";

const frame = (overrides: Partial<DeliverFrame> = {}): DeliverFrame => ({
  type: "deliver",
  deliveryId: "delivery-1",
  attemptNo: 1,
  eventId: "event-1",
  method: "POST",
  path: "/hook/ep_abc",
  query: null,
  headers: JSON.stringify({ host: "hook.backspin.dev", "content-length": "999", "content-type": "application/json", "x-custom": "yes", connection: "keep-alive" }),
  contentType: "application/json",
  body: '{"id":"evt_1","name":"Zoë 🚀","n":1.0}',
  ...overrides,
});

describe("resolveTarget", () => {
  it("adds http:// to bare hosts and applies --path only when the URL has none", () => {
    expect(resolveTarget("localhost:3000")).toBe("http://localhost:3000/");
    expect(resolveTarget("localhost:3000", "/webhooks")).toBe("http://localhost:3000/webhooks");
    expect(resolveTarget("localhost:3000", "webhooks")).toBe("http://localhost:3000/webhooks");
    expect(resolveTarget("http://localhost:3000/already", "/ignored")).toBe("http://localhost:3000/already");
    expect(resolveTarget("https://example.com/hook")).toBe("https://example.com/hook");
  });
});

describe("requestHeaders", () => {
  it("drops host, content-length and hop-by-hop headers and adds the Backspin ones (and the former HookRelay ones)", () => {
    const headers = requestHeaders(frame({ attemptNo: 3 }));
    expect(headers).toMatchObject({ "content-type": "application/json", "x-custom": "yes", "x-backspin-event-id": "event-1", "x-hookrelay-event-id": "event-1", "x-hookrelay-delivery-id": "delivery-1", "x-hookrelay-attempt": "3" });
    expect(headers).not.toHaveProperty("host");
    expect(headers).not.toHaveProperty("content-length");
    expect(headers).not.toHaveProperty("connection");
  });

  it("survives missing or broken header JSON and falls back to the content type", () => {
    expect(requestHeaders(frame({ headers: "{oops", contentType: "text/plain" }))["content-type"]).toBe("text/plain");
    expect(requestHeaders(frame({ headers: null }))["x-hookrelay-event-id"]).toBe("event-1");
  });

  it("joins array header values", () => {
    expect(requestHeaders(frame({ headers: JSON.stringify({ accept: ["a", "b"] }) }))["accept"]).toBe("a, b");
  });
});

describe("forwardDelivery", () => {
  const servers: { close: () => Promise<void> }[] = [];
  afterEach(async () => {
    await Promise.all(servers.splice(0).map((s) => s.close()));
  });

  it("sends the original method, headers, query and exact body bytes", async () => {
    const server = await localServer(() => ({ status: 201, headers: { "x-reply": "yes" }, body: "created" }));
    servers.push(server);

    const result = await forwardDelivery(frame({ query: "a=1&b=2" }), { target: `${server.url}/webhooks/stripe` });

    const received = server.requests[0]!;
    expect(received.method).toBe("POST");
    expect(received.url).toBe("/webhooks/stripe?a=1&b=2");
    expect(received.body.equals(Buffer.from('{"id":"evt_1","name":"Zoë 🚀","n":1.0}', "utf8"))).toBe(true);
    expect(received.headers["x-custom"]).toBe("yes");
    expect(received.headers["x-backspin-event-id"]).toBe("event-1");
    expect(received.headers["x-hookrelay-event-id"]).toBe("event-1");
    expect(received.headers["x-backspin-attempt"]).toBe("1");
    expect(received.headers["x-hookrelay-attempt"]).toBe("1");
    expect(received.headers["content-length"]).toBe(String(Buffer.byteLength(frame().body)));
    expect(received.headers.host).toBe(`127.0.0.1:${server.port}`);
    expect(result).toMatchObject({ ok: true, status: 201, body: "created" });
    expect(result.headers["x-reply"]).toBe("yes");
  });

  it("appends the query to a target that already has one", async () => {
    const server = await localServer();
    servers.push(server);
    await forwardDelivery(frame({ query: "b=2" }), { target: `${server.url}/p?a=1` });
    expect(server.requests[0]!.url).toBe("/p?a=1&b=2");
  });

  it("reports non-2xx answers as failures but keeps status and body", async () => {
    const server = await localServer(() => ({ status: 500, body: "boom" }));
    servers.push(server);
    expect(await forwardDelivery(frame(), { target: server.url })).toMatchObject({ ok: false, status: 500, body: "boom" });
  });

  it("does not follow redirects", async () => {
    const server = await localServer(() => ({ status: 302, headers: { location: "/elsewhere" } }));
    servers.push(server);
    const result = await forwardDelivery(frame(), { target: server.url });
    expect(result.status).toBe(302);
    expect(server.requests).toHaveLength(1);
  });

  it("sends no body for GET", async () => {
    const server = await localServer();
    servers.push(server);
    await forwardDelivery(frame({ method: "GET" }), { target: server.url });
    expect(server.requests[0]!.method).toBe("GET");
    expect(server.requests[0]!.body.length).toBe(0);
  });

  it("classifies a closed port as connection_refused", async () => {
    const port = await freePort();
    const result = await forwardDelivery(frame(), { target: `http://127.0.0.1:${port}` });
    expect(result).toMatchObject({ ok: false, status: null, errorType: "connection_refused" });
  });

  it("classifies a slow server as timeout", async () => {
    const server = await localServer(() => ({ delayMs: 400 }));
    servers.push(server);
    const result = await forwardDelivery(frame(), { target: server.url, timeoutMs: 50 });
    expect(result).toMatchObject({ ok: false, status: null, errorType: "timeout" });
  });
});
