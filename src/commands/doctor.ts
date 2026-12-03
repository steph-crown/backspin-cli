import { lookup } from "node:dns/promises";
import { connect as tlsConnect } from "node:tls";
import WebSocket from "ws";
import { credentialsPath, credentialsPermissionsAreTight, readCredentials, resolveApiUrl } from "../config.js";
import type { Context } from "../context.js";
import { CliError } from "../errors.js";
import { websocketUrl } from "../ws/client.js";
import { parseFrame } from "../ws/protocol.js";
import { resolveTarget } from "../ws/forwarder.js";

export interface DoctorOptions {
  to?: string;
  apiUrl?: string;
}

interface CheckResult {
  ok: boolean;
  detail: string;
}

export async function runDoctor(options: DoctorOptions, ctx: Context): Promise<void> {
  const results: { name: string; result: CheckResult }[] = [];
  const record = async (name: string, check: () => Promise<CheckResult>) => {
    let result: CheckResult;
    try {
      result = await check();
    } catch (error) {
      result = { ok: false, detail: (error as Error).message };
    }
    results.push({ name, result });
    ctx.stdout(`${result.ok ? ctx.paint.green("✓") : ctx.paint.red("✗")} ${name}: ${result.detail}`);
  };

  const credentials = await readCredentials(ctx.env).catch(() => null);
  const apiUrl = resolveApiUrl(options.apiUrl, credentials, ctx.env);
  const url = new URL(apiUrl);

  await record("Credentials file", async () => {
    if (!credentials) return { ok: false, detail: `not found at ${credentialsPath(ctx.env)}. Run \`hookrelay login\`.` };
    const tight = await credentialsPermissionsAreTight(ctx.env);
    return tight
      ? { ok: true, detail: `${credentialsPath(ctx.env)} is readable and private` }
      : { ok: false, detail: `${credentialsPath(ctx.env)} is readable by other users; run chmod 600 on it` };
  });

  await record("DNS", async () => {
    const found = await lookup(url.hostname);
    return { ok: true, detail: `${url.hostname} resolves to ${found.address}` };
  });

  await record("TLS certificate", () => checkTls(url));

  await record("WebSocket", async () => {
    if (!credentials) return { ok: false, detail: "skipped: you are not logged in" };
    return pingWebSocket(apiUrl, credentials.apiKey);
  });

  if (options.to) {
    const target = resolveTarget(options.to);
    await record("Local forwarding URL", async () => {
      const response = await ctx.fetchImpl(target, { method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(3000) });
      return { ok: true, detail: `${target} answered with HTTP ${response.status}` };
    });
  }

  const failed = results.filter((r) => !r.result.ok).length;
  if (failed > 0) {
    throw new CliError(`${failed} check${failed === 1 ? "" : "s"} failed.`);
  }
  ctx.stdout(ctx.paint.green("Everything looks good."));
}

function checkTls(url: URL): Promise<CheckResult> {
  if (url.protocol !== "https:") {
    return Promise.resolve({ ok: true, detail: "skipped (plain http; use https outside of local development)" });
  }
  return new Promise((resolve) => {
    const socket = tlsConnect({ host: url.hostname, port: Number(url.port) || 443, servername: url.hostname, rejectUnauthorized: false, timeout: 8000 }, () => {
      const certificate = socket.getPeerCertificate();
      const days = certificate.valid_to ? Math.floor((new Date(certificate.valid_to).getTime() - Date.now()) / 86_400_000) : null;
      const authorized = socket.authorized;
      const reason = socket.authorizationError ? String(socket.authorizationError) : "untrusted certificate";
      socket.end();
      if (!authorized) return resolve({ ok: false, detail: `certificate is not trusted (${reason})` });
      if (days !== null && days < 0) return resolve({ ok: false, detail: `certificate expired ${-days} days ago` });
      resolve({ ok: true, detail: days === null ? "certificate is valid" : `certificate is valid for ${days} more days` });
    });
    socket.on("error", (error) => resolve({ ok: false, detail: error.message }));
    socket.on("timeout", () => {
      socket.destroy();
      resolve({ ok: false, detail: "timed out connecting" });
    });
  });
}

function pingWebSocket(apiUrl: string, apiKey: string): Promise<CheckResult> {
  return new Promise((resolve) => {
    const socket = new WebSocket(websocketUrl(apiUrl), { headers: { Authorization: `Bearer ${apiKey}` }, handshakeTimeout: 8000 });
    const timer = setTimeout(() => {
      socket.terminate();
      resolve({ ok: false, detail: "no pong within 8 seconds" });
    }, 8000);
    const settle = (result: CheckResult) => {
      clearTimeout(timer);
      socket.close();
      resolve(result);
    };
    socket.on("unexpected-response", (_request, response) => {
      response.resume();
      settle({ ok: false, detail: `handshake refused with HTTP ${response.statusCode}${response.statusCode === 401 ? " (API key invalid or revoked)" : ""}` });
    });
    socket.on("error", (error) => settle({ ok: false, detail: error.message }));
    socket.on("close", (_code, reason) => {
      if (reason.length > 0) settle({ ok: false, detail: `server closed the connection: ${reason.toString()}` });
    });
    socket.on("message", (data) => {
      const frame = parseFrame(data.toString());
      if (frame?.type === "hello") socket.send(JSON.stringify({ type: "ping" }));
      if (frame?.type === "pong") settle({ ok: true, detail: `${websocketUrl(apiUrl)} answered ping with pong` });
    });
  });
}
