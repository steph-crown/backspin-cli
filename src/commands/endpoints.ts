import type { Context } from "../context.js";
import { loadSession } from "../context.js";
import { renderTable } from "../output.js";

export async function runEndpointsList(options: { json?: boolean; apiUrl?: string }, ctx: Context): Promise<void> {
  const { client } = await loadSession(ctx, options.apiUrl);
  const endpoints = await client.endpoints();
  if (options.json) {
    ctx.stdout(JSON.stringify(endpoints, null, 2));
    return;
  }
  if (endpoints.length === 0) {
    ctx.stdout("No endpoints yet. Create one in the dashboard first.");
    return;
  }
  ctx.stdout(renderTable(["NAME", "PROVIDER", "PUBLIC ID", "URL"], endpoints.map((e) => [e.name, e.provider.toLowerCase(), e.publicId, e.url])));
}
