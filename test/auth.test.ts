import { describe, expect, it } from "vitest";
import { deviceLogin } from "../src/auth.js";
import { CliError } from "../src/errors.js";
import { jsonResponse } from "./helpers.js";

const START = { deviceCode: "device-code", userCode: "BCDF-GHJK", verificationUri: "https://app.hookrelay.dev/device", expiresIn: 900, interval: 5 };

function scripted(polls: (() => Response)[]) {
  const calls: { url: string; body: unknown }[] = [];
  let poll = 0;
  const fetchImpl = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
    if (url.endsWith("/api/v1/auth/device")) return jsonResponse(START);
    const next = polls[poll++] ?? polls[polls.length - 1]!;
    return next();
  }) as typeof fetch;
  return { fetchImpl, calls };
}

const pending = () => jsonResponse({ error: "authorization_pending" }, 400);
const token = () => jsonResponse({ apiKey: "hr_live_key", workspaceId: "ws-1" });

function options(fetchImpl: typeof fetch, extra: Partial<Parameters<typeof deviceLogin>[0]> = {}) {
  const logs: string[] = [];
  const sleeps: number[] = [];
  return {
    logs,
    sleeps,
    opts: {
      apiUrl: "http://localhost:8080",
      deviceName: "my-laptop",
      clientVersion: "1.0.0",
      openBrowser: false,
      log: (line: string) => logs.push(line),
      fetchImpl,
      sleep: async (ms: number) => void sleeps.push(ms),
      ...extra,
    },
  };
}

describe("deviceLogin", () => {
  it("shows the code, polls at the server's interval and returns the credentials", async () => {
    const { fetchImpl, calls } = scripted([pending, pending, token]);
    const { opts, logs, sleeps } = options(fetchImpl);

    const credentials = await deviceLogin(opts);

    expect(credentials).toEqual({ apiKey: "hr_live_key", workspaceId: "ws-1", apiUrl: "http://localhost:8080" });
    expect(logs.join("\n")).toContain("enter: BCDF-GHJK");
    expect(sleeps).toEqual([5000, 5000, 5000]);
    expect(calls[0]!.body).toEqual({ deviceName: "my-laptop", clientVersion: "1.0.0" });
    expect(calls[1]!.body).toEqual({ deviceCode: "device-code" });
  });

  it("slows down by the interval the server asks for", async () => {
    const { fetchImpl } = scripted([() => jsonResponse({ error: "slow_down", interval: 10 }, 400), token]);
    const { opts, sleeps } = options(fetchImpl);
    await deviceLogin(opts);
    expect(sleeps).toEqual([5000, 10_000]);
  });

  it("opens the browser only when asked", async () => {
    const opened: string[] = [];
    await deviceLogin(options(scripted([token]).fetchImpl, { openBrowser: true, open: (url) => void opened.push(url) }).opts);
    expect(opened).toEqual(["https://app.hookrelay.dev/device"]);

    opened.length = 0;
    await deviceLogin(options(scripted([token]).fetchImpl, { openBrowser: false, open: (url) => void opened.push(url) }).opts);
    expect(opened).toEqual([]);
  });

  it.each([
    ["expired_token", /expired/],
    ["access_denied", /denied/],
    ["invalid_grant", /no longer valid/],
  ])("stops on %s with a helpful message", async (error, message) => {
    const { fetchImpl } = scripted([() => jsonResponse({ error }, 400)]);
    const failure = deviceLogin(options(fetchImpl).opts);
    await expect(failure).rejects.toThrow(CliError);
    await expect(deviceLogin(options(fetchImpl).opts)).rejects.toThrow(message);
  });

  it("gives up once the code's lifetime has passed even if the server keeps answering pending", async () => {
    const { fetchImpl } = scripted([pending]);
    let clock = 0;
    const { opts } = options(fetchImpl, { now: () => (clock += 400_000) });
    await expect(deviceLogin(opts)).rejects.toThrow(/expired/);
  });
});
