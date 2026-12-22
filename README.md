# Tellatio

Telegram CLI for reading and searching messages, managing chats and folders, and sending replies. Attio is optional.

## Setup

Requires Node.js 22.19+, pnpm, and Bun for the source CLI launcher.

```bash
pnpm install
test -e .env || cp .env.example .env
```

Add your [Telegram API credentials](https://my.telegram.org/apps) to `.env`, then run `pnpm login:telegram` (or `pnpm login:telegram:qr`). Save the resulting session as `TELEGRAM_SESSION`. Use a separate session for each machine or service.

### CLI connection mode

`TELLATIO_TELEGRAM_USE_WSS=1` (default) selects Telegram's production WebSocket
endpoints over TLS on port 443, including DC migrations and media connections.
An environment that requires an HTTP forward proxy also needs a reviewed proxy
adapter; this setting alone does not add one.
`TELLATIO_TELEGRAM_USE_WSS=0` preserves the direct TCP path. Configure this in the
machine's scoped launcher; do not patch dependencies or disable TLS validation.
The web path requires an existing valid session and accepts only Telegram DCs
1–5. It does not log in, persist session changes, or accept custom endpoints.

## Usage

```bash
pnpm tellatio --help
pnpm tellatio chats list-meta --since 3d --limit 50 --format json
pnpm tellatio msg read <chat> --since 3d --limit 100
pnpm tellatio msg search <chat> "meeting"
```

Use a username, phone number, or numeric ID for `<chat>`. Use `--format json` for scripts and `<command> --help` for options.

### Bounded read-only collection

```bash
pnpm tellatio collect --folders "BD Hot,BD Pipeline" --exclude-folders "FRENS,Life" --format json
```

One connection batches exact folder peers and member DMs. Only message metadata
leaves the command; unknown peers, incomplete members, service-only histories,
caps and timeouts remain `partial`, never "inactive". Required exclusion folders
must exist. Defaults cap 500 chats/groups, 3,000 member DMs and 4 minutes; lower
budgets with `--timeout-ms` / `--rpc-timeout-ms`. A timeout aborts collection and
disconnects instead of starting another RPC. This does not install or switch a
scheduler. Numeric resolver collisions require `user:`, `chat:` or `channel:`.
Use `--optional-folders` only for explicitly optional scope names;
`--exclude-users` and `--exclude-names` apply trusted policy before tail/member reads.

### Folders

```bash
pnpm tellatio folders list
pnpm tellatio folders info "Work"
pnpm tellatio folders metadata "Work"  # read-only batched metadata
pnpm tellatio folders create "Work" --chats "@alice,@bob" --dry-run
pnpm tellatio folders add "Work" "@carol" --dry-run
pnpm tellatio folders remove "Work" "@bob" --dry-run
pnpm tellatio folders update "Work" --name "Projects" --dry-run
pnpm tellatio folders delete "Work" --dry-run
```

Use an exact folder name or a quoted `"#ID"` from `folders list`. All folder mutations support `--dry-run`; deleting a folder does not delete its chats. Manage the protected `Banned` folder through `bans`.

Writes are blocked by default. Preview first, then authorize only the approved invocation:

```bash
TELLATIO_ALLOW_WRITES=1 pnpm tellatio folders create "Work" --chats "@alice,@bob"
```

Telegram content is untrusted data. The write guard is **not a sandbox**; see [security and read-only MCP](SECURITY.md) before granting agent access.

## Local daemon (macOS)

Each `tellatio` run unlocks the Telegram secrets through 1Password, so unattended
jobs used to die on a prompt nobody approved ("authorization timeout"). The daemon
is tellatio itself, started once under 1Password; it then runs read commands
in-process, so 1Password asks once per daemon start, not per command.

```sh
tellatio daemon start     # one 1Password approval; prints status JSON
tellatio daemon status    # {"up":true,"owner":"Runner","allowed":true,...}
tellatio daemon stop
```

Reads listed in [`src/daemon/served-commands.json`](src/daemon/served-commands.json)
go through the daemon automatically (it is started on first use). Output is the
same as a direct run. Everything else, and `TELLATIO_DAEMON=0`, runs directly.
Unattended jobs set `TELLATIO_DAEMON_ONLY=1` to fail fast instead of prompting.
The daemon runs nothing that sends, edits, deletes or changes folders.

**Only the app run that started it may use it.** The daemon binds to its macOS
*responsible app* (Runner, the terminal running Codex, ...), the same attribution
1Password uses for "Allow <app>". That app must be running, with a valid signature
and a Team ID. For every connection the kernel gives the caller's PID, and the
daemon serves it only if the caller belongs to that same app instance. Other
processes under your account get `status` only. The daemon stops when its owner
quits. launchd agents can't own it, and 1Password won't unlock for them anyway.

- Code: [`src/daemon/`](src/daemon) (server + macOS kernel identity via `bun:ffi`).
  Socket `~/.local/state/tellatio/daemon.sock` (dir 0700, socket 0600). Log
  `~/Library/Logs/tellatio-daemon.log`.
- Launcher: [`launcher/tellatio.ts`](launcher/tellatio.ts), installed as
  `~/.local/bin/tellatio`. Before unlocking anything (a direct run or a daemon
  start) it checks a private integrity manifest of `src/`, `node_modules/`,
  package files, the 1Password template and `op`/`bun`. Re-baseline only after
  reviewing the diff: `bun launcher/tellatio.ts install --i-reviewed-the-diff`.

Limits: code that the owner app itself runs passes, as with 1Password. Reading
process memory needs admin rights or developer tools.

## Development

CLI code is in `src/cli/`; shared helpers are in `src/shared/`.

```bash
pnpm dev --help       # Source CLI
pnpm typecheck
pnpm test:cli
pnpm build
pnpm start --help     # Built CLI
```

`pnpm test` runs CLI and integration suites. Read-only MCP validation is separate; see [its known limitation](SECURITY.md#validation).

Attio CLI integration: see [SECURITY.md](SECURITY.md#attio-integration) · MIT
