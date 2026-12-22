// Local Tellatio daemon (macOS). `tellatio daemon start` (the launcher) runs
// `tellatio daemon serve` under 1Password once; this process then keeps the
// Telegram secrets in its own memory and runs read commands for its owner, so
// 1Password approves once per daemon start instead of once per command.
//
// Owner-only: at start the daemon records its macOS responsible app (Runner, the
// terminal running Codex, ...), which is the same attribution 1Password uses for
// "Allow <app>". The owner must be a running app with a kernel-valid signature and
// a Team ID. For every connection the kernel supplies the caller's PID
// (LOCAL_PEERPID); the request runs only if the caller's responsible app is that
// same owner instance. Everyone else gets `status` (allowed=false) and is refused
// and logged. The daemon exits when the owner quits or its PID is reused.
//
// Commands run in-process through the CLI's own parser (cli.serve), one at a
// time, only if listed in served-commands.json (reads only; nothing sends, edits,
// deletes or changes folders). Socket: ~/.local/state/tellatio/daemon.sock (dir
// 0700, socket 0600). Protocol: one JSON line each way per connection:
//   {"op":"status"} | {"op":"call","args":[...]} | {"op":"stop"}
import * as fs from "fs";
import * as net from "net";
import * as path from "path";
import { DAEMON_DIR, DAEMON_SOCKET } from "./client";
import { peerPid, pidPath, pidStart, responsiblePid, teamId } from "./macos";

const PIDFILE = path.join(DAEMON_DIR, "daemon.pid");
const SERVED: Set<string> = new Set(
  (JSON.parse(fs.readFileSync(path.join(__dirname, "served-commands.json"), "utf8")) as { commands: string[] }).commands,
);
const OWNER_CHECK_MS = 20_000;

interface Runner {
  serve(argv: string[], options: { stdout: (s: string) => void; exit: (code: number) => void; env: Record<string, string | undefined> }): Promise<void>;
}

type Reply = Record<string, unknown>;

function log(msg: string): void {
  process.stderr.write(`${new Date().toISOString()} [tellatio-daemon] ${msg}\n`);
}

class Owner {
  readonly path: string | null;
  readonly start: string | null;
  readonly team: string | null;
  readonly name: string;
  constructor(readonly pid: number | null) {
    this.path = pid ? pidPath(pid) : null;
    this.start = pid ? pidStart(pid) : null;
    this.team = pid ? teamId(pid) : null;
    const p = this.path ?? "?";
    this.name = p.includes(".app/") ? path.basename(p.split(".app/")[0]) : path.basename(p);
  }
  valid(): boolean {
    return Boolean(this.pid && this.pid !== process.pid && this.path && this.start && this.team);
  }
  alive(): boolean {
    return this.pid !== null && pidStart(this.pid) === this.start && pidPath(this.pid) === this.path;
  }
  admits(caller: number | null): boolean {
    return caller !== null && this.alive() && responsiblePid(caller) === this.pid;
  }
}

function claimSingleInstance(): boolean {
  fs.mkdirSync(DAEMON_DIR, { recursive: true, mode: 0o700 });
  fs.chmodSync(DAEMON_DIR, 0o700);
  for (let i = 0; i < 2; i++) {
    try {
      fs.writeFileSync(PIDFILE, String(process.pid), { flag: "wx", mode: 0o600 });
      return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
    const other = Number(fs.readFileSync(PIDFILE, "utf8"));
    try {
      if (other && other !== process.pid) {
        process.kill(other, 0);
        return false;
      }
    } catch {
      /* stale pid file */
    }
    try { fs.unlinkSync(PIDFILE); } catch { /* raced */ }
  }
  return false;
}

export async function serveDaemon(cli: Runner): Promise<void> {
  if (process.platform !== "darwin") throw new Error("tellatio daemon is macOS-only");
  if (!process.env["TELEGRAM_SESSION"]) throw new Error("daemon serve must be started by the launcher: tellatio daemon start");
  const owner = new Owner(responsiblePid(process.pid));
  if (!owner.valid()) {
    log(`refusing to start: responsible app ${owner.path ?? "?"} is not a code-signed app (start it from Runner, a terminal or another signed app, never launchd)`);
    process.exit(3);
  }
  if (!claimSingleInstance()) {
    log("another tellatio daemon is running; exiting");
    process.exit(0);
  }

  const since = new Date().toISOString();
  let served = 0;
  let queue: Promise<unknown> = Promise.resolve();
  let stopping = false;

  const status = (allowed: boolean): Reply => ({ ok: true, up: true, since, served, owner: owner.name, pid: process.pid, allowed });

  async function run(args: string[]): Promise<Reply> {
    let stdout = "";
    let exitCode = 0;
    await cli.serve(args, { stdout: (s) => { stdout += s; }, exit: (code) => { exitCode = code; }, env: process.env });
    served++;
    return { ok: exitCode === 0, exitCode, stdout };
  }

  async function handle(req: Reply | null, caller: number | null): Promise<Reply> {
    const op = req?.["op"];
    const allowed = owner.admits(caller);
    if (op === "status") return status(allowed);
    if (!allowed) {
      log(`refused ${JSON.stringify(op)} from pid ${caller} (${caller ? pidPath(caller) ?? "?" : "?"}): not part of ${owner.name}'s run`);
      return { ok: false, denied: true, owner: owner.name, error: `tellatio daemon belongs to ${owner.name}'s run; this process is not part of it` };
    }
    if (op === "stop") {
      setTimeout(() => shutdown("stop request"), 50);
      return { ok: true, stopping: true };
    }
    if (op === "call" && Array.isArray(req?.["args"])) {
      const args = (req!["args"] as unknown[]).map(String);
      if (!SERVED.has(args.slice(0, 2).join(" "))) return { ok: false, unsupported: true, error: `not served by the daemon: ${args.slice(0, 2).join(" ")}` };
      const result = queue.then(() => run(args)); // one Telegram command at a time
      queue = result.catch(() => undefined);
      return result.catch((err: unknown) => ({ ok: false, error: String((err as Error)?.message ?? err).slice(0, 300) }));
    }
    return { ok: false, error: "bad request" };
  }

  const server = net.createServer((sock) => {
    const fd = (sock as unknown as { _handle?: { fd?: number } })._handle?.fd;
    const caller = typeof fd === "number" && fd >= 0 ? peerPid(fd) : null;
    let buf = "";
    sock.setEncoding("utf8");
    sock.on("error", () => undefined);
    sock.on("data", async (chunk: string) => {
      buf += chunk;
      const i = buf.indexOf("\n");
      if (i < 0) {
        if (buf.length > 65536) sock.destroy();
        return;
      }
      let req: Reply | null = null;
      try { req = JSON.parse(buf.slice(0, i)); } catch { req = null; }
      buf = "";
      const reply = await handle(req, caller);
      if (!sock.destroyed) sock.end(JSON.stringify(reply) + "\n");
    });
  });

  function shutdown(reason: string): void {
    if (stopping) return;
    stopping = true;
    log(`${reason}: shutting down`);
    server.close();
    for (const file of [DAEMON_SOCKET]) {
      try { fs.unlinkSync(file); } catch { /* gone */ }
    }
    try { if (fs.readFileSync(PIDFILE, "utf8") === String(process.pid)) fs.unlinkSync(PIDFILE); } catch { /* gone */ }
    setTimeout(() => process.exit(0), 500).unref();
  }

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGHUP", () => shutdown("SIGHUP"));
  setInterval(() => {
    if (!owner.alive()) {
      log(`owner ${owner.name} (pid ${owner.pid}) is gone`);
      shutdown("owner exited");
    }
  }, OWNER_CHECK_MS);

  try { fs.unlinkSync(DAEMON_SOCKET); } catch { /* none */ }
  const oldMask = process.umask(0o177);
  await new Promise<void>((resolve) => server.listen(DAEMON_SOCKET, () => resolve()));
  process.umask(oldMask);
  fs.chmodSync(DAEMON_SOCKET, 0o600);
  log(`listening on ${DAEMON_SOCKET}; owner ${owner.name} (pid ${owner.pid}, team ${owner.team})`);
}
