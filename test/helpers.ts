import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebSocketServer } from "ws";
import type { Context } from "../src/context.js";
import { painter } from "../src/output.js";

export async function tempConfigEnv(): Promise<{ env: Record<string, string>; cleanup: () => Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), "hookrelay-cli-test-"));
  return { env: { HOOKRELAY_CONFIG_DIR: join(dir, "config") }, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

export interface CapturedRequest {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  body: Buffer;
}

export async function localServer(
  respond: (request: CapturedRequest) => { status?: number; headers?: Record<string, string>; body?: string; delayMs?: number } = () => ({}),
): Promise<{ url: string; port: number; requests: CapturedRequest[]; close: () => Promise<void> }> {
  const requests: CapturedRequest[] = [];
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const captured: CapturedRequest = { method: req.method ?? "", url: req.url ?? "", headers: req.headers, body: Buffer.concat(chunks) };
      requests.push(captured);
      const reply = respond(captured);
      setTimeout(() => {
        res.writeHead(reply.status ?? 200, reply.headers ?? {});
        res.end(reply.body ?? "");
      }, reply.delayMs ?? 0);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}`,
    port,
    requests,
    close: () => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }),
  };
}

export async function freePort(): Promise<number> {
  const server = await localServer();
  const port = server.port;
  await server.close();
  return port;
}

export interface FakeSocketServer {
  url: string;
  wss: WebSocketServer;
  close: () => Promise<void>;
}

export async function fakeSocketServer(options: ConstructorParameters<typeof WebSocketServer>[0] = {}): Promise<FakeSocketServer> {
  const wss = new WebSocketServer({ host: "127.0.0.1", port: 0, ...options });
  await new Promise<void>((resolve) => wss.on("listening", () => resolve()));
  const port = (wss.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}`,
    wss,
    close: () =>
      new Promise<void>((resolve) => {
        for (const client of wss.clients) client.terminate();
        wss.close(() => resolve());
      }),
  };
}

export interface TestContext {
  ctx: Context;
  out: string[];
  err: string[];
}

export function testContext(env: Record<string, string>, fetchImpl: typeof fetch = fetch): TestContext {
  const out: string[] = [];
  const err: string[] = [];
  const ctx: Context = {
    env,
    stdout: (text) => out.push(text),
    stderr: (text) => err.push(text),
    fetchImpl,
    version: "9.9.9",
    hostname: () => "test-host",
    paint: painter(false),
    sleep: async () => undefined,
    now: () => new Date(2026, 10, 2, 14, 32, 1),
  };
  return { ctx, out, err };
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

export function waitFor<T>(check: () => T | undefined | false, timeoutMs = 3000): Promise<T> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = () => {
      const value = check();
      if (value) return resolve(value);
      if (Date.now() - started > timeoutMs) return reject(new Error("timed out waiting for condition"));
      setTimeout(tick, 10);
    };
    tick();
  });
}
