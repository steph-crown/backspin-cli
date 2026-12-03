import { deviceLogin } from "../auth.js";
import { credentialsPath, readCredentials, resolveApiUrl, writeCredentials } from "../config.js";
import type { Context } from "../context.js";

export interface LoginOptions {
  apiUrl?: string;
  deviceName?: string;
  browser: boolean;
}

export async function runLogin(options: LoginOptions, ctx: Context): Promise<void> {
  const existing = await readCredentials(ctx.env).catch(() => null);
  const apiUrl = resolveApiUrl(options.apiUrl, existing, ctx.env);
  const credentials = await deviceLogin({
    apiUrl,
    deviceName: options.deviceName ?? ctx.hostname(),
    clientVersion: ctx.version,
    openBrowser: options.browser,
    log: ctx.stdout,
    fetchImpl: ctx.fetchImpl,
    sleep: ctx.sleep,
  });
  const path = await writeCredentials(credentials, ctx.env);
  ctx.stdout(`Logged in to workspace ${credentials.workspaceId}.`);
  ctx.stdout(`Credentials saved to ${path || credentialsPath(ctx.env)}`);
}
