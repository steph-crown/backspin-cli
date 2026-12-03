#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Command, InvalidArgumentError } from "commander";
import { defaultContext, type Context } from "./context.js";
import { CliError } from "./errors.js";
import { runDoctor } from "./commands/doctor.js";
import { runEndpointsList } from "./commands/endpoints.js";
import { runEventsList } from "./commands/events/list.js";
import { runEventsShow } from "./commands/events/show.js";
import { runEventsTail } from "./commands/events/tail.js";
import { runFixturesSend } from "./commands/fixtures.js";
import { runListen } from "./commands/listen.js";
import { runLogin } from "./commands/login.js";
import { runLogout } from "./commands/logout.js";
import { runReplay } from "./commands/replay.js";
import { runWhoami } from "./commands/whoami.js";

function positiveInt(value: string): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) throw new InvalidArgumentError("must be a positive whole number");
  return parsed;
}

function interruptSignal(): AbortSignal {
  const controller = new AbortController();
  process.once("SIGINT", () => controller.abort());
  process.once("SIGTERM", () => controller.abort());
  return controller.signal;
}

export function buildProgram(ctx: Context): Command {
  const program = new Command();
  program
    .name("hookrelay")
    .description("Receive webhooks on localhost, inspect events and replay them")
    .version(ctx.version)
    .option("--api-url <url>", "API base URL (default: the one you logged in to, or HOOKRELAY_API_URL)")
    .showHelpAfterError();

  const apiUrl = () => program.opts<{ apiUrl?: string }>().apiUrl;

  program
    .command("login")
    .description("Sign in with your browser")
    .option("--device-name <name>", "name shown when you approve this device")
    .option("--no-browser", "print the code without opening a browser")
    .action((opts: { deviceName?: string; browser: boolean }) => runLogin({ apiUrl: apiUrl(), deviceName: opts.deviceName, browser: opts.browser }, ctx));

  program.command("logout").description("Forget the saved credentials").action(() => runLogout(ctx));

  program
    .command("whoami")
    .description("Show the workspace and scopes of the saved API key")
    .option("--json", "print JSON")
    .action((opts: { json?: boolean }) => runWhoami({ ...opts, apiUrl: apiUrl() }, ctx));

  program
    .command("listen <endpoint>")
    .description("Forward events for an endpoint (name, public id or id) to a local URL")
    .option("-f, --forward-to <url>", "local URL to send events to, e.g. localhost:3000/webhooks")
    .option("--path <path>", "path appended when --forward-to has none")
    .option("--no-forward", "do not forward; acknowledge every delivery with 200 and print it")
    .option("--once", "exit after the first successful delivery")
    .option("--max-in-flight <n>", "deliveries handled at the same time", positiveInt)
    .option("--allow-multiple", "allow several listeners on the same destination")
    .option("--destination-name <name>", "name of this machine's destination (default: hostname)")
    .option("--timeout <seconds>", "per-request timeout towards your local server", positiveInt, 30)
    .action((endpoint: string, opts: { forwardTo?: string; path?: string; forward: boolean; once?: boolean; maxInFlight?: number; allowMultiple?: boolean; destinationName?: string; timeout: number }) =>
      runListen(
        {
          endpoint,
          forwardTo: opts.forwardTo,
          path: opts.path,
          forward: opts.forward,
          once: opts.once,
          maxInFlight: opts.maxInFlight,
          allowMultiple: opts.allowMultiple,
          destinationName: opts.destinationName,
          timeoutMs: opts.timeout * 1000,
          apiUrl: apiUrl(),
          signal: interruptSignal(),
        },
        ctx,
      ),
    );

  const events = program.command("events").description("Inspect received events");
  events
    .command("list")
    .description("List recent events")
    .option("-e, --endpoint <endpoint>", "only this endpoint")
    .option("-t, --type <type>", "only this event type")
    .option("-n, --limit <n>", "how many events", positiveInt, 20)
    .option("--json", "print JSON")
    .action((opts: { endpoint?: string; type?: string; limit: number; json?: boolean }) => runEventsList({ ...opts, apiUrl: apiUrl() }, ctx));
  events
    .command("tail")
    .description("Print new events as they arrive")
    .option("-e, --endpoint <endpoint>", "only this endpoint")
    .option("-t, --type <type>", "only this event type")
    .option("--interval <seconds>", "polling interval", positiveInt, 2)
    .action((opts: { endpoint?: string; type?: string; interval: number }) =>
      runEventsTail({ endpoint: opts.endpoint, type: opts.type, intervalSeconds: opts.interval, apiUrl: apiUrl(), signal: interruptSignal() }, ctx),
    );
  events
    .command("show <id>")
    .description("Show one event")
    .option("--json", "print JSON")
    .action((id: string, opts: { json?: boolean }) => runEventsShow(id, { ...opts, apiUrl: apiUrl() }, ctx));

  program
    .command("replay <eventId>")
    .description("Queue an event for delivery again")
    .option("-d, --destination <id>", "only this destination")
    .action((eventId: string, opts: { destination?: string }) => runReplay(eventId, { ...opts, apiUrl: apiUrl() }, ctx));

  const fixtures = program.command("fixtures").description("Send saved test events");
  fixtures
    .command("send")
    .description("Send a bookmarked event to your routes")
    .requiredOption("--bookmark <id>", "bookmark to send")
    .option("-d, --destination <id>", "only this destination")
    .option("--wait", "wait for the delivery outcome")
    .action((opts: { bookmark: string; destination?: string; wait?: boolean }) => runFixturesSend({ ...opts, apiUrl: apiUrl() }, ctx));

  const endpoints = program.command("endpoints").description("Your webhook endpoints");
  endpoints
    .command("list")
    .description("List endpoints")
    .option("--json", "print JSON")
    .action((opts: { json?: boolean }) => runEndpointsList({ ...opts, apiUrl: apiUrl() }, ctx));

  program
    .command("doctor")
    .description("Check DNS, TLS, the WebSocket connection, your credentials and a local URL")
    .option("--to <url>", "also check that this local URL answers")
    .action((opts: { to?: string }) => runDoctor({ ...opts, apiUrl: apiUrl() }, ctx));

  return program;
}

export async function main(argv: string[], ctx: Context = defaultContext()): Promise<number> {
  try {
    await buildProgram(ctx).parseAsync(argv, { from: "user" });
    return 0;
  } catch (error) {
    if (error instanceof CliError) {
      ctx.stderr(`Error: ${error.message}`);
      return error.exitCode;
    }
    const code = (error as { code?: string; exitCode?: number }).code;
    if (typeof code === "string" && code.startsWith("commander.")) {
      return (error as { exitCode: number }).exitCode;
    }
    ctx.stderr(`Unexpected error: ${(error as Error).message}`);
    if (process.env.DEBUG) ctx.stderr((error as Error).stack ?? "");
    return 1;
  }
}

/**
 * True when this file is the program being run, not something a test imported. The command
 * is usually a symlink (npm link, a global install): process.argv[1] keeps the symlink path
 * while import.meta.url is the real file, so compare real paths or the CLI exits silently.
 */
function isEntryPoint(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
