import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  configDir,
  credentialsPath,
  credentialsPermissionsAreTight,
  DEFAULT_API_URL,
  deleteCredentials,
  normalizeApiUrl,
  readCredentials,
  requireCredentials,
  resolveApiUrl,
  writeCredentials,
} from "../src/config.js";
import { CliError } from "../src/errors.js";
import { tempConfigEnv } from "./helpers.js";

describe("credentials file", () => {
  let env: Record<string, string>;
  let cleanup: () => Promise<void>;

  beforeEach(async () => {
    ({ env, cleanup } = await tempConfigEnv());
  });
  afterEach(() => cleanup());

  const credentials = { apiKey: "hr_live_abc", workspaceId: "ws-1", apiUrl: "http://localhost:8080" };

  it("round-trips and is private to the user", async () => {
    await writeCredentials(credentials, env);

    expect(await readCredentials(env)).toEqual(credentials);
    if (process.platform !== "win32") {
      expect((await stat(credentialsPath(env))).mode & 0o777).toBe(0o600);
      expect((await stat(dirname(credentialsPath(env)))).mode & 0o777).toBe(0o700);
    }
    expect(await credentialsPermissionsAreTight(env)).toBe(true);
  });

  it("overwriting keeps the file private and leaves no temporary file behind", async () => {
    await writeCredentials(credentials, env);
    await writeCredentials({ ...credentials, apiKey: "hr_live_new" }, env);

    expect((await readCredentials(env))?.apiKey).toBe("hr_live_new");
    const { readdir } = await import("node:fs/promises");
    expect(await readdir(dirname(credentialsPath(env)))).toEqual(["credentials.json"]);
  });

  it("reports loosened permissions", async () => {
    if (process.platform === "win32") return;
    await writeCredentials(credentials, env);
    const { chmod } = await import("node:fs/promises");
    await chmod(credentialsPath(env), 0o644);
    expect(await credentialsPermissionsAreTight(env)).toBe(false);
  });

  it("returns null when never logged in and a clear error from requireCredentials", async () => {
    expect(await readCredentials(env)).toBeNull();
    await expect(requireCredentials(env)).rejects.toThrow(/hookrelay login/);
  });

  it("rejects a corrupted or incomplete file with advice", async () => {
    await mkdir(dirname(credentialsPath(env)), { recursive: true });
    await writeFile(credentialsPath(env), "{not json");
    await expect(readCredentials(env)).rejects.toThrow(CliError);
    await writeFile(credentialsPath(env), JSON.stringify({ apiKey: "x" }));
    await expect(readCredentials(env)).rejects.toThrow(/missing fields/);
  });

  it("logout deletes the file and reports whether there was one", async () => {
    await writeCredentials(credentials, env);
    expect(await deleteCredentials(env)).toBe(true);
    expect(await deleteCredentials(env)).toBe(false);
    await expect(readFile(credentialsPath(env))).rejects.toThrow();
  });
});

describe("locations and API URL", () => {
  it("prefers HOOKRELAY_CONFIG_DIR, then XDG_CONFIG_HOME, then ~/.config", () => {
    expect(configDir({ HOOKRELAY_CONFIG_DIR: "/a" })).toBe("/a");
    expect(configDir({ XDG_CONFIG_HOME: "/x" })).toBe(join("/x", "hookrelay"));
    expect(configDir({})).toMatch(/\.config[\\/]hookrelay$/);
  });

  it("resolves the API URL from flag, then environment, then saved credentials, then the default", () => {
    const saved = { apiKey: "k", workspaceId: "w", apiUrl: "https://saved.example" };
    expect(resolveApiUrl("https://flag.example/", saved, { HOOKRELAY_API_URL: "https://env.example" })).toBe("https://flag.example");
    expect(resolveApiUrl(undefined, saved, { HOOKRELAY_API_URL: "https://env.example" })).toBe("https://env.example");
    expect(resolveApiUrl(undefined, saved, {})).toBe("https://saved.example");
    expect(resolveApiUrl(undefined, null, {})).toBe(DEFAULT_API_URL);
  });

  it("rejects URLs without a scheme", () => {
    expect(() => normalizeApiUrl("localhost:8080")).toThrow(CliError);
    expect(normalizeApiUrl(" http://localhost:8080// ")).toBe("http://localhost:8080");
  });
});
