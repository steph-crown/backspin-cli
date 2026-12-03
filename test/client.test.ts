import { describe, expect, it } from "vitest";
import { ApiClient, ApiError, pollDeviceToken, startDeviceAuth } from "../src/api/client.js";
import { CliError } from "../src/errors.js";
import { jsonResponse } from "./helpers.js";

function recorder(respond: (url: URL, init: RequestInit) => Response) {
  const calls: { url: URL; init: RequestInit }[] = [];
  const fetchImpl = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ url, init: init ?? {} });
    return respond(url, init ?? {});
  }) as typeof fetch;
  return { fetchImpl, calls };
}

describe("ApiClient", () => {
  it("authenticates every call and builds queries without empty values", async () => {
    const { fetchImpl, calls } = recorder(() => jsonResponse([]));
    const client = new ApiClient("http://localhost:8080/", "hr_live_key", fetchImpl);

    await client.events({ endpointId: "e1", limit: 5, eventType: undefined, from: "" });

    const call = calls[0]!;
    expect(call.url.pathname).toBe("/cli/v1/events");
    expect(call.url.searchParams.get("endpointId")).toBe("e1");
    expect(call.url.searchParams.get("limit")).toBe("5");
    expect(call.url.searchParams.has("eventType")).toBe(false);
    expect(call.url.searchParams.has("from")).toBe(false);
    expect((call.init.headers as Record<string, string>).Authorization).toBe("Bearer hr_live_key");
  });

  it("posts JSON bodies and encodes ids", async () => {
    const { fetchImpl, calls } = recorder(() => jsonResponse({ deliveriesQueued: 1 }));
    const client = new ApiClient("http://x", "k", fetchImpl);

    await client.replay("a/b", "dest-1");
    await client.ensureRoute({ endpointId: "e", destinationName: "laptop", path: "/p" });
    await client.sendBookmark("b1", { wait: true, destinationId: "d1" });

    expect(calls[0]!.url.pathname).toBe("/cli/v1/events/a%2Fb/replay");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ destinationId: "dest-1" });
    expect(calls[1]!.url.pathname).toBe("/cli/v1/routes:ensure");
    expect(JSON.parse(String(calls[1]!.init.body))).toEqual({ endpointId: "e", destinationName: "laptop", path: "/p" });
    expect(calls[2]!.url.searchParams.get("wait")).toBe("true");
    expect(calls[2]!.url.searchParams.get("destinationId")).toBe("d1");
  });

  it("explains a revoked key and surfaces server messages", async () => {
    const unauthorized = new ApiClient("http://x", "k", recorder(() => jsonResponse({ detail: "nope" }, 401)).fetchImpl);
    await expect(unauthorized.me()).rejects.toThrow(/hookrelay login/);

    const forbidden = new ApiClient("http://x", "k", recorder(() => jsonResponse({ detail: "API key lacks the REPLAY scope" }, 403)).fetchImpl);
    const error = await forbidden.replay("e").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(403);
    expect((error as ApiError).message).toContain("lacks the REPLAY scope");
  });

  it("turns network failures into a readable error", async () => {
    const fetchImpl = (async () => {
      throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
    }) as typeof fetch;
    const error = await new ApiClient("http://localhost:1", "k", fetchImpl).me().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CliError);
    expect((error as Error).message).toMatch(/Could not reach http:\/\/localhost:1 \(ECONNREFUSED\)/);
  });
});

describe("device endpoints", () => {
  it("starts a request and maps token errors into a union", async () => {
    const { fetchImpl, calls } = recorder((url) =>
      url.pathname.endsWith("/token") ? jsonResponse({ error: "slow_down", interval: 15 }, 400) : jsonResponse({ deviceCode: "d", userCode: "U", verificationUri: "v", expiresIn: 1, interval: 5 }),
    );

    expect((await startDeviceAuth("http://x/", { deviceName: "n", clientVersion: "1" }, fetchImpl)).deviceCode).toBe("d");
    expect(calls[0]!.url.pathname).toBe("/api/v1/auth/device");
    expect(await pollDeviceToken("http://x", "d", fetchImpl)).toEqual({ kind: "error", error: "slow_down", interval: 15 });
  });

  it("returns the key on success and throws on unexpected statuses", async () => {
    const ok = recorder(() => jsonResponse({ apiKey: "hr_live_k", workspaceId: "w" })).fetchImpl;
    expect(await pollDeviceToken("http://x", "d", ok)).toEqual({ kind: "token", apiKey: "hr_live_k", workspaceId: "w" });
    const broken = recorder(() => new Response("oops", { status: 500 })).fetchImpl;
    await expect(pollDeviceToken("http://x", "d", broken)).rejects.toThrow(/500/);
  });
});
