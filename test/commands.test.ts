import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { credentialsPath, writeCredentials } from "../src/config.js";
import { runEventsTail } from "../src/commands/events/tail.js";
import { runListen } from "../src/commands/listen.js";
import { main } from "../src/index.js";
import { fakeSocketServer, jsonResponse, localServer, tempConfigEnv, testContext, waitFor } from "./helpers.js";

let env: Record<string, string>;
let cleanup: () => Promise<void>;
beforeEach(async () => {
  ({ env, cleanup } = await tempConfigEnv());
});
afterEach(() => cleanup());

const login = (apiUrl: string) => writeCredentials({ apiKey: "hr_live_key", workspaceId: "ws-1", apiUrl }, env);

const ENDPOINTS = [
  { id: "e-1", publicId: "ep_stripe", name: "stripe-test", provider: "STRIPE", url: "http://x/hook/ep_stripe" },
  { id: "e-2", publicId: "ep_other", name: "other", provider: "GENERIC", url: "http://x/hook/ep_other" },
];
const SUMMARY = { id: "ev-1", endpointId: "e-1", receivedAt: "2026-11-02T14:00:00Z", method: "POST", path: "/hook/ep_stripe", eventType: "charge.succeeded", signatureStatus: "VERIFIED", isDuplicate: false, deliveryCount: 1, overallState: "SUCCEEDED" };

function api(routes: Record<string, (url: URL, init: RequestInit) => Response>, passthroughOrigins: string[] = []) {
  const calls: { method: string; path: string; search: string; body: unknown }[] = [];
  const fetchImpl = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(String(input));
    if (passthroughOrigins.includes(url.origin)) return fetch(input, init);
    calls.push({ method: init?.method ?? "GET", path: url.pathname, search: url.search, body: init?.body ? JSON.parse(String(init.body)) : null });
    const handler = routes[`${init?.method ?? "GET"} ${url.pathname}`];
    return handler ? handler(url, init ?? {}) : jsonResponse({ detail: "not found" }, 404);
  }) as typeof fetch;
  return { fetchImpl, calls };
}

describe("login and logout", () => {
  it("runs the device flow and saves private credentials", async () => {
    const { fetchImpl } = api({
      "POST /api/v1/auth/device": () => jsonResponse({ deviceCode: "dc", userCode: "BCDF-GHJK", verificationUri: "https://app/device", expiresIn: 900, interval: 5 }),
      "POST /api/v1/auth/device/token": () => jsonResponse({ apiKey: "hr_live_new", workspaceId: "ws-9" }),
    });
    const { ctx, out } = testContext(env, fetchImpl);

    const code = await main(["--api-url", "http://localhost:8080", "login", "--no-browser", "--device-name", "my-laptop"], ctx);

    expect(code).toBe(0);
    expect(out.join("\n")).toContain("enter: BCDF-GHJK");
    expect(JSON.parse(await readFile(credentialsPath(env), "utf8"))).toEqual({ apiKey: "hr_live_new", workspaceId: "ws-9", apiUrl: "http://localhost:8080" });

    const second = testContext(env, fetchImpl);
    expect(await main(["logout"], second.ctx)).toBe(0);
    expect(second.out.join("\n")).toContain("Removed");
    const third = testContext(env, fetchImpl);
    await main(["logout"], third.ctx);
    expect(third.out.join("\n")).toContain("not logged in");
  });

  it("explains how to log in when there are no credentials, with a non-zero exit code", async () => {
    const { ctx, err } = testContext(env);
    expect(await main(["whoami"], ctx)).toBe(1);
    expect(err.join("\n")).toContain("backspin login");
  });
});

describe("read commands", () => {
  beforeEach(() => login("http://api.test"));

  it("whoami shows names, and keeps the ids in --json", async () => {
    const { fetchImpl } = api({
      "GET /cli/v1/me": () => jsonResponse({ workspaceId: "ws-1", userId: "u-1", keyId: "k-1", scopes: ["CLI"], userName: "alice", userEmail: "alice@example.com", workspaceName: "alice's workspace" }),
    });
    const plain = testContext(env, fetchImpl);
    await main(["whoami"], plain.ctx);
    const text = plain.out.join("\n");
    expect(text).toMatch(/Workspace\s+alice's workspace/);
    expect(text).toMatch(/User\s+alice \(alice@example\.com\)/);
    expect(text).not.toContain("ws-1");

    const json = testContext(env, fetchImpl);
    await main(["whoami", "--json"], json.ctx);
    expect(JSON.parse(json.out.join("\n"))).toMatchObject({ workspaceId: "ws-1", userId: "u-1", workspaceName: "alice's workspace", userName: "alice" });
  });

  it("whoami, endpoints list and events list/show print what the API returned", async () => {
    const { fetchImpl, calls } = api({
      "GET /cli/v1/me": () => jsonResponse({ workspaceId: "ws-1", userId: "u-1", keyId: "k-1", scopes: ["CLI", "READ"] }),
      "GET /cli/v1/endpoints": () => jsonResponse(ENDPOINTS),
      "GET /cli/v1/events": () => jsonResponse([SUMMARY]),
      "GET /cli/v1/events/ev-1": () => jsonResponse({ ...SUMMARY, query: "a=1", headers: { "x-test": "one" }, body: '{"id":"evt_1"}', contentType: "application/json", sourceIp: "1.2.3.4", sizeBytes: 14 }),
    });

    const whoami = testContext(env, fetchImpl);
    await main(["whoami"], whoami.ctx);
    expect(whoami.out.join("\n")).toMatch(/Scopes\s+CLI, READ/);
    // an older server sends no names: the ids are shown instead
    expect(whoami.out.join("\n")).toMatch(/Workspace\s+ws-1/);
    expect(whoami.out.join("\n")).toMatch(/User\s+u-1/);

    const endpoints = testContext(env, fetchImpl);
    await main(["endpoints", "list"], endpoints.ctx);
    expect(endpoints.out.join("\n")).toMatch(/stripe-test\s+stripe\s+ep_stripe/);

    const list = testContext(env, fetchImpl);
    await main(["events", "list", "--endpoint", "stripe-test", "--type", "charge.succeeded", "--limit", "5"], list.ctx);
    expect(list.out.join("\n")).toMatch(/ev-1\s+2026-11-02T14:00:00Z\s+POST\s+charge.succeeded/);
    const eventsCall = calls.find((c) => c.path === "/cli/v1/events")!;
    expect(eventsCall.search).toContain("endpointId=e-1");
    expect(eventsCall.search).toContain("eventType=charge.succeeded");
    expect(eventsCall.search).toContain("limit=5");

    const show = testContext(env, fetchImpl);
    await main(["events", "show", "ev-1"], show.ctx);
    const shown = show.out.join("\n");
    expect(shown).toContain("POST /hook/ep_stripe?a=1");
    expect(shown).toContain('"id": "evt_1"');
    expect(shown).toContain("x-test: one");

    const json = testContext(env, fetchImpl);
    await main(["events", "list", "--json"], json.ctx);
    expect(JSON.parse(json.out.join("\n"))[0].id).toBe("ev-1");
  });

  it("reports an unknown endpoint with the names that do exist", async () => {
    const { fetchImpl } = api({ "GET /cli/v1/endpoints": () => jsonResponse(ENDPOINTS) });
    const { ctx, err } = testContext(env, fetchImpl);
    expect(await main(["events", "list", "--endpoint", "nope"], ctx)).toBe(1);
    expect(err.join("\n")).toContain("stripe-test, other");
  });

  it("replay and fixtures send report the outcome", async () => {
    const { fetchImpl, calls } = api({
      "POST /cli/v1/events/ev-1/replay": () => jsonResponse({ deliveriesQueued: 2 }, 202),
      "POST /cli/v1/bookmarks/bm-1/send": () => jsonResponse({ eventId: "ev-9", deliveriesQueued: 1, deliveries: [{ id: "d-1", destinationId: "dest-1", state: "SUCCEEDED", attemptCount: 1 }] }),
    });
    const replay = testContext(env, fetchImpl);
    await main(["replay", "ev-1", "--destination", "dest-1"], replay.ctx);
    expect(replay.out.join("\n")).toContain("Queued 2 deliveries");
    expect(calls[0]!.body).toEqual({ destinationId: "dest-1" });

    const fixtures = testContext(env, fetchImpl);
    await main(["fixtures", "send", "--bookmark", "bm-1", "--wait"], fixtures.ctx);
    expect(fixtures.out.join("\n")).toMatch(/as event ev-9/);
    expect(fixtures.out.join("\n")).toMatch(/d-1\s+dest-1\s+succeeded\s+1/);
    expect(calls[1]!.search).toContain("wait=true");
  });

  it("surfaces a 403 for a missing scope as a plain error", async () => {
    const { fetchImpl } = api({ "POST /cli/v1/events/ev-1/replay": () => jsonResponse({ detail: "API key lacks the REPLAY scope" }, 403) });
    const { ctx, err } = testContext(env, fetchImpl);
    expect(await main(["replay", "ev-1"], ctx)).toBe(1);
    expect(err.join("\n")).toContain("lacks the REPLAY scope");
  });

  it("tail prints new events once and uses the last received time as the cursor", async () => {
    const newer = { ...SUMMARY, id: "ev-2", receivedAt: "2026-11-02T14:00:05Z", eventType: "invoice.paid" };
    let poll = 0;
    const { fetchImpl, calls } = api({
      "GET /cli/v1/events": () => jsonResponse(poll++ === 0 ? [SUMMARY] : poll === 2 ? [newer, SUMMARY] : [newer, SUMMARY]),
    });
    const { ctx, out } = testContext(env, fetchImpl);

    await runEventsTail({ intervalSeconds: 1, maxPolls: 2 }, ctx);

    expect(out.filter((line) => line.includes("charge.succeeded"))).toHaveLength(1);
    expect(out.filter((line) => line.includes("invoice.paid"))).toHaveLength(1);
    expect(calls[1]!.search).toContain("from=2026-11-02T14%3A00%3A00Z");
  });
});

describe("listen", () => {
  it("forwards a delivery to the local server, acknowledges it and exits with --once", async () => {
    const local = await localServer(() => ({ status: 200, body: "got it" }));
    const gateway = await fakeSocketServer();
    const received: Record<string, unknown>[] = [];
    gateway.wss.on("connection", (socket) => {
      socket.send(JSON.stringify({ type: "hello", protocol: 1 }));
      socket.on("message", (data) => {
        const frame = JSON.parse(data.toString()) as Record<string, unknown>;
        received.push(frame);
        if (frame.type === "subscribe") {
          socket.send(JSON.stringify({ type: "subscribed", sessionId: "s", destinations: frame.destinations }));
          socket.send(JSON.stringify({
            type: "deliver", deliveryId: "dl-1", attemptNo: 0, eventId: "ev-1", method: "POST", path: "/hook/ep_stripe", query: "x=1",
            headers: JSON.stringify({ "x-test": "one", host: "hook.backspin.dev" }), contentType: "application/json", body: '{"type":"charge.succeeded","email":"a@b.com"}',
          }));
        }
      });
    });
    await login(gateway.url);
    const { fetchImpl, calls } = api({
      "GET /cli/v1/endpoints": () => jsonResponse(ENDPOINTS),
      "POST /cli/v1/routes:ensure": () => jsonResponse({ endpointId: "e-1", destinationId: "dest-1", routeId: "r-1" }),
    }, [local.url]);
    const { ctx, out } = testContext(env, fetchImpl);

    try {
      await runListen({ endpoint: "ep_stripe", forwardTo: `${local.url}/webhooks`, forward: true, once: true, apiUrl: gateway.url }, ctx);

      expect(calls.find((c) => c.path === "/cli/v1/routes:ensure")!.body).toEqual({ endpointId: "e-1", destinationName: "test-host" });
      const request = local.requests[0]!;
      expect(request.url).toBe("/webhooks?x=1");
      expect(request.body.toString()).toBe('{"type":"charge.succeeded","email":"a@b.com"}');
      expect(request.headers["x-backspin-delivery-id"]).toBe("dl-1");
      expect(request.headers["x-hookrelay-delivery-id"]).toBe("dl-1");
      expect(received.find((f) => f.type === "subscribe")).toMatchObject({ destinations: ["dest-1"], allowMultiple: false });
      expect(received.find((f) => f.type === "ack")).toMatchObject({ deliveryId: "dl-1", ok: true, status: 200, body: "got it" });
      expect(out.join("\n")).toContain("14:32:01  stripe  charge.succeeded  →  POST /webhooks?x=1  200");
    } finally {
      await Promise.all([local.close(), gateway.close()]);
    }
  });

  it("acknowledges with 200 and prints when --no-forward is used", async () => {
    const gateway = await fakeSocketServer();
    const received: Record<string, unknown>[] = [];
    gateway.wss.on("connection", (socket) => {
      socket.send(JSON.stringify({ type: "hello", protocol: 1 }));
      socket.on("message", (data) => {
        const frame = JSON.parse(data.toString()) as Record<string, unknown>;
        received.push(frame);
        if (frame.type === "subscribe") {
          socket.send(JSON.stringify({ type: "subscribed", sessionId: "s", destinations: [] }));
          socket.send(JSON.stringify({ type: "deliver", deliveryId: "dl-2", attemptNo: 0, eventId: "ev-2", method: "POST", path: "/hook/ep_other", query: null, headers: "{}", contentType: null, body: "{}" }));
        }
      });
    });
    await login(gateway.url);
    const { fetchImpl } = api({
      "GET /cli/v1/endpoints": () => jsonResponse(ENDPOINTS),
      "POST /cli/v1/routes:ensure": () => jsonResponse({ endpointId: "e-2", destinationId: "dest-2", routeId: "r-2" }),
    });
    const { ctx, out } = testContext(env, fetchImpl);

    try {
      await runListen({ endpoint: "other", forward: false, once: true, apiUrl: gateway.url }, ctx);
      expect(received.find((f) => f.type === "ack")).toMatchObject({ ok: true, status: 200 });
      expect(out.join("\n")).toContain("/hook/ep_other");
    } finally {
      await gateway.close();
    }
  });

  it("requires --forward-to unless --no-forward is given", async () => {
    await login("http://api.test");
    const { ctx, err } = testContext(env);
    expect(await main(["listen", "stripe-test"], ctx)).toBe(1);
    expect(err.join("\n")).toContain("--forward-to");
  });

  it("refuses a malformed --max-in-flight before doing anything", async () => {
    await login("http://api.test");
    const { ctx } = testContext(env);
    expect(await main(["listen", "stripe-test", "-f", "localhost:3000", "--max-in-flight", "zero"], ctx)).not.toBe(0);
  });
});

describe("doctor", () => {
  it("passes against a healthy gateway and local server, and fails clearly otherwise", async () => {
    const local = await localServer(() => ({ status: 404 }));
    const gateway = await fakeSocketServer();
    gateway.wss.on("connection", (socket) => {
      socket.send(JSON.stringify({ type: "hello", protocol: 1 }));
      socket.on("message", (data) => {
        if ((JSON.parse(data.toString()) as { type: string }).type === "ping") socket.send(JSON.stringify({ type: "pong" }));
      });
    });
    await login(gateway.url);
    const healthy = testContext(env);
    try {
      expect(await main(["doctor", "--to", local.url], healthy.ctx)).toBe(0);
      const text = healthy.out.join("\n");
      expect(text).toContain("✓ Credentials file");
      expect(text).toContain("✓ DNS");
      expect(text).toContain("✓ WebSocket");
      expect(text).toContain("✓ Local forwarding URL");
      expect(text).toContain("answered with HTTP 404");
    } finally {
      await local.close();
    }

    const broken = testContext(env);
    try {
      expect(await main(["doctor", "--to", "http://127.0.0.1:1"], broken.ctx)).toBe(1);
      expect(broken.out.join("\n")).toContain("✗ Local forwarding URL");
      expect(broken.err.join("\n")).toContain("1 check failed");
    } finally {
      await gateway.close();
    }
  });

  it("reports a missing login", async () => {
    const { ctx, out } = testContext(env);
    expect(await main(["--api-url", "http://127.0.0.1:9", "doctor"], ctx)).toBe(1);
    expect(out.join("\n")).toContain("✗ Credentials file");
    expect(out.join("\n")).toContain("skipped: you are not logged in");
  });
});
