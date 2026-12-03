import { chmod, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { CliError } from "./errors.js";

export const DEFAULT_API_URL = "https://api-hookrelay.stephcrown.com";

export interface Credentials {
  apiKey: string;
  workspaceId: string;
  apiUrl: string;
}

type Env = Record<string, string | undefined>;

export function configDir(env: Env = process.env): string {
  if (env.HOOKRELAY_CONFIG_DIR) return env.HOOKRELAY_CONFIG_DIR;
  if (env.XDG_CONFIG_HOME) return join(env.XDG_CONFIG_HOME, "hookrelay");
  return join(homedir(), ".config", "hookrelay");
}

export function credentialsPath(env: Env = process.env): string {
  return join(configDir(env), "credentials.json");
}

export function normalizeApiUrl(url: string): string {
  const trimmed = url.trim().replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(trimmed)) {
    throw new CliError(`Invalid API URL "${url}": it must start with http:// or https://`);
  }
  return trimmed;
}

export function resolveApiUrl(flag: string | undefined, credentials: Credentials | null, env: Env = process.env): string {
  return normalizeApiUrl(flag ?? env.HOOKRELAY_API_URL ?? credentials?.apiUrl ?? DEFAULT_API_URL);
}

export async function readCredentials(env: Env = process.env): Promise<Credentials | null> {
  let raw: string;
  try {
    raw = await readFile(credentialsPath(env), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new CliError(`Cannot read ${credentialsPath(env)}: ${(error as Error).message}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new CliError(`${credentialsPath(env)} is not valid JSON. Run \`hookrelay login\` again.`);
  }
  const candidate = parsed as Partial<Credentials>;
  if (typeof candidate.apiKey !== "string" || typeof candidate.workspaceId !== "string" || typeof candidate.apiUrl !== "string") {
    throw new CliError(`${credentialsPath(env)} is missing fields. Run \`hookrelay login\` again.`);
  }
  return { apiKey: candidate.apiKey, workspaceId: candidate.workspaceId, apiUrl: candidate.apiUrl };
}

export async function writeCredentials(credentials: Credentials, env: Env = process.env): Promise<string> {
  const dir = configDir(env);
  const path = credentialsPath(env);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, JSON.stringify(credentials, null, 2) + "\n", { mode: 0o600 });
  await chmod(temporary, 0o600);
  await rename(temporary, path);
  return path;
}

export async function deleteCredentials(env: Env = process.env): Promise<boolean> {
  try {
    await rm(credentialsPath(env));
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

export async function credentialsPermissionsAreTight(env: Env = process.env): Promise<boolean> {
  if (process.platform === "win32") return true;
  const info = await stat(credentialsPath(env));
  return (info.mode & 0o077) === 0;
}

export async function requireCredentials(env: Env = process.env): Promise<Credentials> {
  const credentials = await readCredentials(env);
  if (!credentials) {
    throw new CliError("You are not logged in. Run `hookrelay login` first.");
  }
  return credentials;
}
