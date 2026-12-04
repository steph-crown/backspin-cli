# HookRelay CLI

Receive webhooks on your own machine, inspect events and replay them. Part of [HookRelay](https://hookrelay.stephcrown.com): see [forwarding webhooks to localhost](https://hookrelay.stephcrown.com/forward-webhooks-to-localhost) and [replaying webhooks](https://hookrelay.stephcrown.com/replay-webhooks).

```bash
npm install -g hookrelay-cli    # Node 20 or newer; installs the `hookrelay` command
# or run it without installing: npx hookrelay-cli login
hookrelay login                 # approve this device in your browser
hookrelay listen my-endpoint --forward-to localhost:3000/webhooks
```

`hookrelay listen` shows up as a CLI destination in the dashboard. Events sent to the endpoint are delivered to your local server, and the response goes back to HookRelay.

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

Run `hookrelay <command> --help` for every option.

## Pointing it at your server

The default API address is built in. Override it for one command with `--api-url`, or for the shell with `HOOKRELAY_API_URL`:

```bash
hookrelay login --api-url https://api-hookrelay.example.com
```

After login the address is remembered with the credentials in `~/.config/hookrelay/credentials.json` (or `$XDG_CONFIG_HOME/hookrelay`, or `$HOOKRELAY_CONFIG_DIR`).

## Develop

```bash
npm ci
npm run build && node dist/index.js --help
npm test
npm run typecheck
```

Releasing: bump the version, then `npm publish` (it builds first). See [`../DEPLOY.md`](../DEPLOY.md).
