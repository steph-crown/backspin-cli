import { chmod, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { CliError } from "./errors.js";

export const DEFAULT_API_URL = "https://api-backspin.stephcrown.com";

export interface Credentials {
  apiKey: string;
  workspaceId: string;
  apiUrl: string;
}

type Env = Record<string, string | undefined>;

export function configDir(env: Env = process.env): string {
  if (env.BACKSPIN_CONFIG_DIR) return env.BACKSPIN_CONFIG_DIR;
  if (env.HOOKRELAY_CONFIG_DIR) return env.HOOKRELAY_CONFIG_DIR; // the former name of the variable
  if (env.XDG_CONFIG_HOME) return join(env.XDG_CONFIG_HOME, "backspin");
  return join(homedir(), ".config", "backspin");
}

export function credentialsPath(env: Env = process.env): string {
  return join(configDir(env), "credentials.json");
}

/**
 * Where the CLI kept its credentials when it was called HookRelay. Read as a fallback so people who signed in under the old
 * name stay signed in; never written to. Not used when a config folder was chosen explicitly.
 */
function legacyCredentialsPath(env: Env): string | null {
  if (env.BACKSPIN_CONFIG_DIR || env.HOOKRELAY_CONFIG_DIR) return null;
  const base = env.XDG_CONFIG_HOME ? join(env.XDG_CONFIG_HOME, "hookrelay") : join(homedir(), ".config", "hookrelay");
  return join(base, "credentials.json");
}

/** The credentials file in use: the current location, or the old one when that is the only one that exists. */
export async function existingCredentialsPath(env: Env = process.env): Promise<string> {
  const current = credentialsPath(env);
  try {
    await stat(current);
    return current;
  } catch {
    // fall through to the former location
  }
  const legacy = legacyCredentialsPath(env);
  if (legacy) {
    try {
      await stat(legacy);
      return legacy;
    } catch {
      // neither exists
    }
  }
  return current;
}

export function normalizeApiUrl(url: string): string {
  const trimmed = url.trim().replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(trimmed)) {
    throw new CliError(`Invalid API URL "${url}": it must start with http:// or https://`);
  }
  return trimmed;
}

export function resolveApiUrl(flag: string | undefined, credentials: Credentials | null, env: Env = process.env): string {
  return normalizeApiUrl(flag ?? env.BACKSPIN_API_URL ?? env.HOOKRELAY_API_URL ?? credentials?.apiUrl ?? DEFAULT_API_URL);
}

export async function readCredentials(env: Env = process.env): Promise<Credentials | null> {
  const path = await existingCredentialsPath(env);
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new CliError(`Cannot read ${path}: ${(error as Error).message}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new CliError(`${path} is not valid JSON. Run \`backspin login\` again.`);
  }
  const candidate = parsed as Partial<Credentials>;
  if (typeof candidate.apiKey !== "string" || typeof candidate.workspaceId !== "string" || typeof candidate.apiUrl !== "string") {
    throw new CliError(`${path} is missing fields. Run \`backspin login\` again.`);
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
  // both locations, so logging out really logs out of an old sign-in too
  let removed = false;
  for (const path of [credentialsPath(env), legacyCredentialsPath(env)]) {
    if (!path) continue;
    try {
      await rm(path);
      removed = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return removed;
}

export async function credentialsPermissionsAreTight(env: Env = process.env): Promise<boolean> {
  if (process.platform === "win32") return true;
  const info = await stat(await existingCredentialsPath(env));
  return (info.mode & 0o077) === 0;
}

export async function requireCredentials(env: Env = process.env): Promise<Credentials> {
  const credentials = await readCredentials(env);
  if (!credentials) {
    throw new CliError("You are not logged in. Run `backspin login` first.");
  }
  return credentials;
}
