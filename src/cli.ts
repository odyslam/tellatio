#!/usr/bin/env node
process.umask(0o077);
/**
 * Tellatio CLI - Full Telegram API for agents.
 *
 * `tellatio daemon serve|status|stop` is handled here, outside the incur command
 * tree, so the daemon is never exposed as an MCP tool. `daemon start` belongs to
 * the launcher (launcher/tellatio.ts), which unlocks the secrets first.
 */

import { cliForDaemon, serveCli } from "./cli/registry";

async function daemonCommand(action: string | undefined): Promise<void> {
  // Loaded lazily: the server uses bun:ffi (Bun only); everything else must still run under Node.
  if (action === "serve") return (require("./daemon/server") as typeof import("./daemon/server")).serveDaemon(cliForDaemon());
  if (action === "status" || action === "stop") {
    const { daemonRequest } = require("./daemon/client") as typeof import("./daemon/client");
    const reply = (await daemonRequest({ op: action })) ?? { ok: false, error: "tellatio daemon not running" };
    process.stdout.write(JSON.stringify(reply) + "\n");
    process.exit(reply["ok"] ? 0 : 3);
  }
  process.stderr.write("usage: tellatio daemon start|status|stop (start runs through the launcher)\n");
  process.exit(2);
}

const argv = process.argv.slice(2);
if (argv[0] === "daemon") {
  daemonCommand(argv[1]).catch((err: unknown) => {
    process.stderr.write(`tellatio daemon: ${String((err as Error)?.message ?? err)}\n`);
    process.exit(1);
  });
} else {
  serveCli();
}
