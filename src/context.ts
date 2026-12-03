import { createRequire } from "node:module";
import { hostname } from "node:os";
import { ApiClient, type FetchLike } from "./api/client.js";
import { resolveApiUrl, requireCredentials, type Credentials } from "./config.js";
import { colorEnabled, painter, type Painter } from "./output.js";

export interface Context {
  env: Record<string, string | undefined>;
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  fetchImpl: FetchLike;
  version: string;
  hostname: () => string;
  paint: Painter;
  sleep: (ms: number) => Promise<void>;
  now: () => Date;
}

export function readVersion(): string {
  const require = createRequire(import.meta.url);
  return (require("../package.json") as { version: string }).version;
}

export function defaultContext(): Context {
  return {
    env: process.env,
    stdout: (text) => process.stdout.write(text.endsWith("\n") ? text : `${text}\n`),
    stderr: (text) => process.stderr.write(text.endsWith("\n") ? text : `${text}\n`),
    fetchImpl: fetch,
    version: readVersion(),
    hostname: () => hostname(),
    paint: painter(colorEnabled(Boolean(process.stdout.isTTY), process.env)),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: () => new Date(),
  };
}

export interface Session {
  credentials: Credentials;
  client: ApiClient;
  apiUrl: string;
}

export async function loadSession(ctx: Context, apiUrlFlag?: string): Promise<Session> {
  const credentials = await requireCredentials(ctx.env);
  const apiUrl = resolveApiUrl(apiUrlFlag, credentials, ctx.env);
  return { credentials, apiUrl, client: new ApiClient(apiUrl, credentials.apiKey, ctx.fetchImpl) };
}
