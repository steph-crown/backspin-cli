import type { Context } from "../context.js";
import { loadSession } from "../context.js";

export async function runWhoami(options: { json?: boolean; apiUrl?: string }, ctx: Context): Promise<void> {
  const { client, apiUrl } = await loadSession(ctx, options.apiUrl);
  const me = await client.me();
  if (options.json) {
    ctx.stdout(JSON.stringify({ ...me, apiUrl }, null, 2));
    return;
  }
  ctx.stdout(`Workspace  ${me.workspaceId}`);
  ctx.stdout(`User       ${me.userId}`);
  ctx.stdout(`API key    ${me.keyId}`);
  ctx.stdout(`Scopes     ${me.scopes.join(", ")}`);
  ctx.stdout(`API URL    ${apiUrl}`);
}
