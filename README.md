# Backspin CLI

Receive webhooks on your own machine, inspect events and replay them. Part of [Backspin](https://backspin.stephcrown.com): see [forwarding webhooks to localhost](https://backspin.stephcrown.com/forward-webhooks-to-localhost) and [replaying webhooks](https://backspin.stephcrown.com/replay-webhooks).

```bash
npm install -g backspin         # Node 20 or newer; installs the `backspin` command
# or run it without installing: npx backspin login
backspin login                  # approve this device in your browser
backspin listen my-endpoint --forward-to localhost:3000/webhooks
```

`backspin listen` shows up as a CLI destination in the dashboard. Events sent to the endpoint are delivered to your local server, and the response goes back to Backspin.

## Commands

| Command | What it does |
| --- | --- |
| `login`, `logout`, `whoami` | Sign in with the browser, forget the credentials, show the workspace and scopes |
| `listen <endpoint>` | Forward an endpoint's events to a local URL (`-f`, `--path`, `--no-forward`, `--once`, `--max-in-flight`, `--allow-multiple`, `--destination-name`, `--timeout`) |
| `events list`, `events tail`, `events show <id>` | Inspect events (`-e` endpoint, `-t` type, `-n` limit, `--json`) |
| `events replay <eventId>` | Queue an event for delivery again (`-d` destination) |
| `fixtures send` | Send a bookmarked event to your routes (`--wait` for the outcome) |
| `endpoints list` | List endpoints |
| `doctor` | Check DNS, TLS, the WebSocket, your credentials and a local URL (`--to <url>`) |

Run `backspin <command> --help` for every option.

## Pointing it at your server

The default API address is built in. Override it for one command with `--api-url`, or for the shell with `BACKSPIN_API_URL`:

```bash
backspin login --api-url https://api.example.com
```

After login the address is remembered with the credentials in `~/.config/backspin/credentials.json` (or `$XDG_CONFIG_HOME/backspin`, or `$BACKSPIN_CONFIG_DIR`).

## Coming from HookRelay

Backspin is the new name of HookRelay (the package was `hookrelay-cli`, the command `hookrelay`). Install `backspin` instead. You stay signed in: credentials saved under `~/.config/hookrelay` are still read, and `backspin logout` removes them too. `HOOKRELAY_API_URL` and `HOOKRELAY_CONFIG_DIR` still work. Requests forwarded to your local server carry both the new `x-backspin-*` headers and the old `x-hookrelay-*` ones.

## Develop

```bash
npm ci
npm run build && node dist/index.js --help
npm test
npm run typecheck
```

Releasing: bump the version, then `npm publish` (it builds first). See [`../DEPLOY.md`](../DEPLOY.md).
