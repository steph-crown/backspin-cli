import { spawn } from "node:child_process";
import { pollDeviceToken, startDeviceAuth, type FetchLike } from "./api/client.js";
import type { Credentials } from "./config.js";
import { CliError } from "./errors.js";

export interface DeviceLoginOptions {
  apiUrl: string;
  deviceName: string;
  clientVersion: string;
  openBrowser: boolean;
  log: (line: string) => void;
  fetchImpl?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  open?: (url: string) => void;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function openInBrowser(url: string): void {
  const [command, args]: [string, string[]] =
    process.platform === "darwin"
      ? ["open", [url]]
      : process.platform === "win32"
        ? ["cmd", ["/c", "start", "", url]]
        : ["xdg-open", [url]];
  try {
    const child = spawn(command, args, { stdio: "ignore", detached: true });
    child.on("error", () => undefined);
    child.unref();
  } catch {
    // the URL is printed anyway
  }
}

/** The OAuth device flow: show a code, then poll until the user approves it in the dashboard. */
export async function deviceLogin(options: DeviceLoginOptions): Promise<Credentials> {
  const sleep = options.sleep ?? defaultSleep;
  const now = options.now ?? Date.now;
  const start = await startDeviceAuth(options.apiUrl, { deviceName: options.deviceName, clientVersion: options.clientVersion }, options.fetchImpl);

  options.log(`Open ${start.verificationUri} and enter: ${start.userCode}`);
  if (options.openBrowser) (options.open ?? openInBrowser)(start.verificationUri);
  options.log("Waiting for approval...");

  let interval = start.interval;
  const deadline = now() + start.expiresIn * 1000;

  for (;;) {
    await sleep(interval * 1000);
    if (now() > deadline) {
      throw new CliError("The sign-in code expired before it was approved. Run `hookrelay login` again.");
    }
    const result = await pollDeviceToken(options.apiUrl, start.deviceCode, options.fetchImpl);
    if (result.kind === "token") {
      return { apiKey: result.apiKey, workspaceId: result.workspaceId, apiUrl: options.apiUrl };
    }
    switch (result.error) {
      case "authorization_pending":
        break;
      case "slow_down":
        interval = result.interval ?? interval + 5;
        break;
      case "expired_token":
        throw new CliError("The sign-in code expired before it was approved. Run `hookrelay login` again.");
      case "access_denied":
        throw new CliError("The sign-in request was denied in the dashboard.");
      default:
        throw new CliError("The sign-in request is no longer valid. Run `hookrelay login` again.");
    }
  }
}
