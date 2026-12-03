import type { ApiClient } from "../api/client.js";
import type { EndpointInfo } from "../api/types.js";
import { CliError } from "../errors.js";

/** Finds an endpoint by id, public id or (case-insensitive) name. */
export async function findEndpoint(client: ApiClient, reference: string): Promise<EndpointInfo> {
  const endpoints = await client.endpoints();
  const exact = endpoints.find((e) => e.id === reference || e.publicId === reference);
  if (exact) return exact;
  const byName = endpoints.filter((e) => e.name.toLowerCase() === reference.toLowerCase());
  if (byName.length === 1 && byName[0]) return byName[0];
  if (byName.length > 1) {
    throw new CliError(`More than one endpoint is named "${reference}". Use its public id instead: ${byName.map((e) => e.publicId).join(", ")}`);
  }
  const known = endpoints.map((e) => e.name).join(", ") || "none";
  throw new CliError(`No endpoint matches "${reference}". Your endpoints: ${known}`);
}
