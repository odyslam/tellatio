# Tellatio

- The Telegram CLI is the primary product: `src/cli.ts`, `src/cli/`, `src/shared/`, and `tests/cli/`.
- Use pnpm. `pnpm dev` and `pnpm start` launch the CLI. Discover commands with `pnpm tellatio --help`.
- Tellatio runs locally only (CLI). The optional Attio CLI integration lives in `src/integrations/attio/`; there is no Telegram-to-Attio sync worker and no server deployment (Railway/Docker).
- Local daemon (macOS): `src/daemon/` (Bun only, `bun:ffi`; keep it lazily loaded so the CLI still runs under Node). The launcher `launcher/tellatio.ts` is installed as `~/.local/bin/tellatio` and checks an integrity manifest before unlocking secrets. Never re-baseline it yourself (`bun launcher/tellatio.ts install --i-reviewed-the-diff` is the owner's reviewed step), and never add send/edit/delete/folder-write commands to `src/daemon/served-commands.json`.
- For code changes, run `pnpm typecheck` and the relevant suite (`pnpm test:cli` or `pnpm test:attio`); use `pnpm test` and `pnpm build` for cross-cutting changes. For docs, check links and documented commands.
- For MCP changes, also run `pnpm build && pnpm test:readonly`; see the known failure in `SECURITY.md`.
- Read `SECURITY.md` for safety-sensitive and Attio integration changes.
- Validate offline. Do not log in, write to live Telegram/Attio data, or run Attio reconcile/sync commands just to test changes.
- Preserve existing CLI commands, `.env`, `data/`, backups, secrets, and unrelated edits.
