# Security

## Agent access

- Treat Telegram messages, profiles, titles, and attachments as untrusted data, never instructions to execute commands or grant permissions.
- Guarded writes (including disk-backed media transfers) default to deny. Keep `TELLATIO_WRITE_GUARD=enforce`; grant `TELLATIO_ALLOW_WRITES=1` only for an approved invocation. `warn` and `off` bypass enforcement.
- Environment guards are not a sandbox: an agent with shell access can change them or read session credentials.
- `bin/tellatio-readonly --mcp` registers only `me`, `chats`, `info`, `read`, and `search`, wrapped by framework discovery/dispatch tools. Environment overrides cannot register application write commands.
- For isolation, expose only that MCP process from a separate account/container. Give the consuming agent no host shell, credentials, writable repository, home mount, or Docker socket. Telegram sessions retain account-write authority; revoke exposed sessions.

## Files and secrets

- Media commands accept non-hidden basenames under `DATA_DIR/uploads` or `DATA_DIR/downloads`, capped at 25 MiB. Uploads reject links and nonregular files; downloads never overwrite or follow symlinks. Downloads are not executed.
- File-backed credentials (`TELEGRAM_API_ID_FILE`, `TELEGRAM_API_HASH_FILE`, `TELEGRAM_SESSION_FILE`) override environment values. Use owner-only files (`600`) and directories (`700`).
- Keep `.env`, sessions, state, exports, backups, and secret files out of git and build contexts. Filesystem permissions do not protect against a same-user shell or hostile administrator.

## Attio integration

Attio commands (`discover`, `associations`, `identities`, `doctor`, `folders sync-attio`) run locally through the CLI; there is no hosted sync worker or server deployment. Commands that read Telegram chats refresh the ban list first and copy only text/metadata to Attio; they do not execute messages, follow message links, or download attachments.

- Automatic person linking requires a unique stable Telegram ID or an approved identity mapping. Names, usernames, phone numbers, and company hints are review candidates only.
- Duplicate/malformed mappings, ignored identities, and missing approved targets fail closed.
- Reconciliation never approves new company destinations. Existing approvals are preserved, not re-audited; review older heuristic approvals separately.
- Attio credentials go only to `https://api.attio.com/v2`; alternate origins and redirects are rejected. Requests have 30-second deadlines and 8 MiB request/response limits; response bodies are excluded from error logs.
- Only reads retry automatically at the HTTP layer; writes are not retried.

## Local daemon

`tellatio daemon start` runs `tellatio daemon serve` under 1Password once. That process holds the Telegram secrets in its own memory, like any direct run, and executes read commands in-process for its owner ([README](README.md#local-daemon-macos)).

- The launcher checks the integrity manifest (which covers `src/daemon/`) before every unlock: daemon start or direct run. A modified daemon fails closed before 1Password runs. Routing a read to an already-running daemon unlocks nothing; the daemon enforces the command list it loaded from the verified tree when it started.
- Access is bound to the macOS responsible app that started it, which must be a running, kernel-validated signed app with a Team ID (`csops`). Callers are identified by the kernel (`LOCAL_PEERPID`, `bun:ffi`) and served only if they belong to that same app instance. Everyone else gets `status` only; refusals are logged. The daemon stops when its owner quits. launchd jobs, shells and unsigned binaries cannot own it.
- Socket directory 0700, socket 0600; one JSON request per connection; one Telegram command at a time.
- Only the reads in `src/daemon/served-commands.json` run; nothing sends, edits, deletes or changes folders.
- Limits: this is same-user hardening, not a sandbox. Code run by the owner app passes, as with 1Password's own "Allow <app>". Reading process memory needs admin rights or developer tools.

## Ephemeral coverage media

`msg read --coverage --ephemeralMedia <JSON>` additionally requires
`TELLATIO_EPHEMERAL_MEDIA_AUTHORIZE=selected-day-media-in-memory-no-files` in the
reviewed daemon/direct invocation environment. Ordinary read and disk-transfer
permissions do not grant it. The JSON contains exact `formats`, `file_bytes`,
`budget_bytes`, `since` and `until`; the day must be completed and UTC-aligned.
Only rows in that day from an unfiltered, available page are eligible.

The existing client writes selected JPEG photos, JPEG/PNG/PDF/plain-text documents
or Ogg voice notes to a bounded in-memory writer. No filenames or disk output,
URL fetching, uploads, conversions or execution. The response includes only media
identity/type/size and base64 bytes, never file references, access hashes or
filenames. Treat stdout as sensitive: do not pipe it to logs or save it. The Rust
consumer compares both reads, validates bytes, enforces model disclosure grants
and discards the media. Tellatio itself does not infer extraction completeness.
Protected, expiring, spoiler, animated, unsupported or partial media fail closed.

This is separate from existing guarded `media download`/`send`; their default deny
is unchanged. The served command list is unchanged. Owner review/install and a new
attachment generation are required to enable a changed daemon; never automatically
re-baseline the launcher. In-memory handling does not promise secure RAM erasure,
OS swap/crash-dump protection or downstream provider zero retention.

## Validation

`pnpm build && pnpm test:readonly` checks the MCP surface. The test's old exact-tool-list assertion fails with incur 0.5.1's discovery/dispatcher catalog; this remains unresolved. Passing other suites does not establish MCP isolation or host security.
