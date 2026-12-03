import { credentialsPath, deleteCredentials } from "../config.js";
import type { Context } from "../context.js";

export async function runLogout(ctx: Context): Promise<void> {
  const removed = await deleteCredentials(ctx.env);
  ctx.stdout(removed ? `Removed ${credentialsPath(ctx.env)}.` : "You were not logged in.");
}
