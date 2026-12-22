#!/usr/bin/env -S /opt/homebrew/bin/bun --no-env-file --config=/dev/null --no-install
// Tellatio secure launcher (macOS). Installed as ~/.local/bin/tellatio:
//   bun launcher/tellatio.ts install --i-reviewed-the-diff
//
// Before 1Password is ever asked, it checks a private integrity manifest
// (~/.config/tellatio/runtime-integrity.json) of src/, node_modules/, package files,
// the 1Password template and the op/bun binaries. Any change fails closed until an
// explicit, reviewed re-baseline (`install`); nothing re-baselines automatically.
// It then runs `op run -- bun src/cli.ts <args>` with a scrubbed environment, so the
// three Telegram secrets exist only in that process. This file is self-contained:
// it imports no project code, and the installed copy is independent of the checkout.
// It is a tamper/drift tripwire, not isolation from an attacker who controls this OS
// account or root.
//
// Local daemon (src/daemon/server.ts):
//   tellatio daemon start [--no-wait] | status | stop
// Read commands in src/daemon/served-commands.json go through the daemon: one
// 1Password approval per daemon start instead of one per command. Only the app run
// that started the daemon may use it. If the daemon is unavailable, refuses this
// caller, or does not serve the command, the command runs directly as before.
// TELLATIO_DAEMON=0 always runs directly; TELLATIO_DAEMON_ONLY=1 (unattended jobs)
// fails fast with TELLATIO_DAEMON_UNAVAILABLE instead of raising a 1Password prompt.
import { createHash } from "crypto";
import { spawn, spawnSync } from "child_process";
import * as fs from "fs";
import * as net from "net";
import * as os from "os";
import * as path from "path";

const HOME = os.userInfo().homedir;
const ROOT = path.join(HOME, "code/odyslam/tellatio");
const TEMPLATE = path.join(HOME, ".config/tellatio/1password.env");
const MANIFEST = path.join(HOME, ".config/tellatio/runtime-integrity.json");
const INSTALLED = path.join(HOME, ".local/bin/tellatio");
const OP = "/opt/homebrew/bin/op";
const BUN = "/opt/homebrew/bin/bun";
const CONTROLS = ["TELLATIO_TELEGRAM_USE_WSS", "TELLATIO_TELEGRAM_CONNECT_TIMEOUT_MS", "TELLATIO_TELEGRAM_RECONNECT_RETRIES",
  "TELLATIO_BAN_FOLDER_NAME", "TELLATIO_BANNED_USERS", "TELLATIO_DAEMON_DIR"];
const SECRETS = new Set(["TELEGRAM_API_ID", "TELEGRAM_API_HASH", "TELEGRAM_SESSION"]);
const DOTENV_KEYS = new Set(["DATA_DIR", "TELEGRAM_FOLDER_NAME", "SYNC_INTERVAL_SECONDS", "TELLATIO_WRITE_GUARD"]);
const DAEMON_DIR = process.env["TELLATIO_DAEMON_DIR"] || path.join(HOME, ".local/state/tellatio");
const DAEMON_SOCKET = path.join(DAEMON_DIR, "daemon.sock");
const DAEMON_COOLDOWN = path.join(DAEMON_DIR, "start-failed");
const DAEMON_LOG = path.join(HOME, "Library/Logs/tellatio-daemon.log");
const AUTOSTART_COOLDOWN_MS = 10 * 60_000;

class Preflight extends Error {}

// ---------- integrity ----------
function privateFile(file: string): void {
  const st = fs.lstatSync(file);
  if (!st.isFile() || st.uid !== process.getuid!() || (st.mode & 0o077) !== 0) throw new Preflight("config must be an owner-only regular file");
}

function validateTemplate(): void {
  privateFile(TEMPLATE);
  const keys = new Set<string>();
  for (const raw of fs.readFileSync(TEMPLATE, "utf8").split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    let value = eq < 0 ? "" : line.slice(eq + 1).trim();
    if (value.length > 1 && value[0] === value[value.length - 1] && `"'`.includes(value[0])) value = value.slice(1, -1);
    const key = eq < 0 ? line : line.slice(0, eq);
    if (eq < 0 || !SECRETS.has(key) || keys.has(key) || !/^op:\/\/[^\s"'`$\\]+$/.test(value)) throw new Preflight("1Password template must contain only the three Telegram secret references");
    keys.add(key);
  }
  if (keys.size !== SECRETS.size) throw new Preflight("1Password template is incomplete");
}

function fingerprint(root = ROOT): Record<string, unknown> {
  validateTemplate();
  const dotenv = path.join(root, ".env");
  if (fs.existsSync(dotenv)) {
    for (const raw of fs.readFileSync(dotenv, "utf8").split("\n")) {
      const line = raw.trim();
      if (!line || line.startsWith("#")) continue;
      const eq = line.indexOf("=");
      const key = line.slice(0, eq);
      if (eq < 0 || !DOTENV_KEYS.has(key)) throw new Preflight("unexpected Tellatio .env setting");
      if (key === "TELLATIO_WRITE_GUARD" && line.slice(eq + 1).trim().replace(/^["']|["']$/g, "") !== "enforce") throw new Preflight("Tellatio .env cannot disable the write guard");
    }
  }
  const files: Record<string, unknown> = {};
  const record = (file: string, inside?: string): void => {
    let st: fs.Stats;
    try { st = fs.lstatSync(file); } catch { files[file] = null; return; }
    if (st.isSymbolicLink()) {
      const target = fs.realpathSync(file);
      if (inside && !(target + path.sep).startsWith(fs.realpathSync(inside) + path.sep)) throw new Preflight("runtime symlink escapes the reviewed tree");
      files[file] = { link: fs.readlinkSync(file) };
      if (!inside) record(target);
    } else if (st.isFile()) {
      files[file] = createHash("sha256").update(fs.readFileSync(file)).digest("hex");
    } else {
      throw new Preflight("unexpected runtime file type");
    }
  };
  const walk = (dir: string, tree: string): void => {
    for (const name of fs.readdirSync(dir).sort()) {
      const file = path.join(dir, name);
      const st = fs.lstatSync(file);
      if (st.isDirectory()) walk(file, tree);
      else record(file, tree);
    }
  };
  for (const name of ["src", "node_modules"]) {
    const tree = path.join(root, name);
    const st = fs.lstatSync(tree);
    if (!st.isDirectory()) throw new Preflight("reviewed runtime tree unavailable");
    walk(tree, tree);
  }
  for (const name of ["package.json", "pnpm-lock.yaml", "tsconfig.json", ".env", "bunfig.toml"]) {
    const file = path.join(root, name);
    if (fs.existsSync(file) && fs.lstatSync(file).isSymbolicLink()) throw new Preflight("runtime settings must not be symlinks");
    record(file, root);
  }
  for (const file of [TEMPLATE, OP, BUN, path.join(HOME, ".bunfig.toml"), path.join(HOME, ".config/.bunfig.toml")]) record(file);
  return { schemaVersion: 2, files };
}

function checkIntegrity(): void {
  privateFile(MANIFEST);
  if (JSON.stringify(fingerprint()) !== fs.readFileSync(MANIFEST, "utf8").trim()) {
    throw new Preflight("Tellatio runtime changed; secrets locked until explicit review and re-baseline");
  }
}

function secretRun(args: string[]): { command: string[]; env: Record<string, string> } {
  const env: Record<string, string> = {
    HOME, PATH: "/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin", LANG: "en_US.UTF-8", TZ: "America/New_York",
    TELLATIO_WRITE_GUARD: "enforce", TELLATIO_TELEGRAM_USE_WSS: "0", TELLATIO_TELEGRAM_CONNECT_TIMEOUT_MS: "30000",
  };
  for (const key of CONTROLS) if (process.env[key] !== undefined) env[key] = process.env[key]!;
  if (process.env["TELLATIO_ALLOW_WRITES"] === "1") env["TELLATIO_ALLOW_WRITES"] = "1";
  return {
    command: [OP, "run", "--account", "my.1password.com", "--env-file", TEMPLATE, "--",
      BUN, "--no-env-file", "--no-install", "--config=/dev/null", path.join(ROOT, "src/cli.ts"), ...args],
    env,
  };
}

// ---------- daemon client ----------
type Reply = Record<string, any>;

function daemonRequest(body: Reply, timeoutMs: number): Promise<Reply | null> {
  return new Promise((resolve) => {
    if (!fs.existsSync(DAEMON_SOCKET)) return resolve(null);
    let buf = "";
    let done = false;
    const finish = (r: Reply | null) => { if (!done) { done = true; clearTimeout(timer); sock.destroy(); resolve(r); } };
    const sock = net.createConnection(DAEMON_SOCKET);
    const timer = setTimeout(() => finish(null), timeoutMs);
    sock.setEncoding("utf8");
    sock.on("connect", () => sock.write(JSON.stringify(body) + "\n"));
    sock.on("data", (d: string) => {
      buf += d;
      const i = buf.indexOf("\n");
      if (i >= 0) { try { finish(JSON.parse(buf.slice(0, i))); } catch { finish(null); } }
    });
    sock.on("error", () => finish(null));
    sock.on("close", () => finish(null));
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function daemonStart(wait: boolean): Promise<Reply> {
  const st = await daemonRequest({ op: "status" }, 3000);
  if (st?.["ok"]) return st;
  checkIntegrity();
  const { command, env } = secretRun(["daemon", "serve"]);
  fs.mkdirSync(path.dirname(DAEMON_LOG), { recursive: true });
  const log = fs.openSync(DAEMON_LOG, "a", 0o600);
  const child = spawn(command[0], command.slice(1), { cwd: ROOT, env, detached: true, stdio: ["ignore", log, log] });
  child.unref();
  fs.closeSync(log);
  if (!wait) return { ok: true, starting: true };
  let exited = false;
  child.on("exit", () => { exited = true; });
  const started = Date.now();
  while (Date.now() - started < 180_000) {
    await sleep(1000);
    const s = await daemonRequest({ op: "status" }, 3000);
    if (s?.["ok"]) {
      try { fs.unlinkSync(DAEMON_COOLDOWN); } catch { /* none */ }
      return s;
    }
    if (exited) break; // 1Password not approved, or the daemon refused to start
  }
  fs.mkdirSync(DAEMON_DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(DAEMON_COOLDOWN, new Date().toISOString(), { mode: 0o600 });
  return { ok: false, error: `tellatio daemon did not start (1Password not approved?); see ${DAEMON_LOG}` };
}

function inCooldown(): boolean {
  try { return Date.now() - fs.statSync(DAEMON_COOLDOWN).mtimeMs < AUTOSTART_COOLDOWN_MS; } catch { return false; }
}

let daemonSkipReason = "";

/** Run a read through the daemon. Returns false (with daemonSkipReason) to run the
 * command directly. No integrity check is needed here: nothing is unlocked, and the
 * daemon enforces its own command list, loaded from the verified tree at its start.
 * Starting the daemon (daemonStart) does check integrity first. */
async function viaDaemon(args: string[]): Promise<boolean> {
  let st = await daemonRequest({ op: "status" }, 3000);
  if (!st?.["ok"]) {
    // This list only decides whether to start a daemon; the daemon re-checks every call.
    const served = JSON.parse(fs.readFileSync(path.join(ROOT, "src/daemon/served-commands.json"), "utf8")) as { commands: string[] };
    if (!served.commands.includes(args.slice(0, 2).join(" "))) { daemonSkipReason = "command not served by the daemon"; return false; }
    if (inCooldown()) { daemonSkipReason = "a daemon start failed in the last 10 minutes"; return false; }
    st = await daemonStart(true);
  }
  if (!st?.["ok"]) { daemonSkipReason = String(st?.["error"] ?? "daemon unavailable"); return false; }
  if (st["allowed"] === false) { daemonSkipReason = `daemon belongs to ${st["owner"]}'s run`; return false; }
  const res = await daemonRequest({ op: "call", args }, 600_000);
  if (!res) { daemonSkipReason = "daemon did not answer"; return false; }
  if (res["denied"] || res["unsupported"]) { daemonSkipReason = String(res["error"]); return false; }
  const code = typeof res["exitCode"] === "number" ? res["exitCode"] : res["ok"] ? 0 : 1;
  // A write to a pipe is asynchronous: exiting before it drains truncates the reply at the pipe buffer (64 KiB).
  await new Promise<void>((done) => process.stdout.write(String(res["stdout"] ?? ""), () => done()));
  process.exit(code);
}

// ---------- install (explicit re-baseline) ----------
function install(): void {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15);
  fs.mkdirSync(path.dirname(INSTALLED), { recursive: true });
  fs.mkdirSync(path.dirname(MANIFEST), { recursive: true, mode: 0o700 });
  if (fs.existsSync(INSTALLED)) fs.copyFileSync(INSTALLED, `${INSTALLED}.bak-${stamp}`);
  if (fs.existsSync(MANIFEST)) fs.copyFileSync(MANIFEST, `${MANIFEST}.bak-${stamp}`);
  fs.copyFileSync(path.join(ROOT, "launcher/tellatio.ts"), INSTALLED);
  fs.chmodSync(INSTALLED, 0o755);
  fs.writeFileSync(`${MANIFEST}.tmp`, JSON.stringify(fingerprint()) + "\n", { mode: 0o600 });
  fs.renameSync(`${MANIFEST}.tmp`, MANIFEST);
  checkIntegrity();
  process.stdout.write(`installed ${INSTALLED} and re-baselined ${MANIFEST} (backups .bak-${stamp})\n`);
}

// ---------- main ----------
async function main(args: string[]): Promise<void> {
  if (args[0] === "install") {
    if (args[1] !== "--i-reviewed-the-diff") throw new Preflight("usage: bun launcher/tellatio.ts install --i-reviewed-the-diff");
    return install();
  }
  if (args[0] === "daemon" && args[1] !== "serve") {
    const action = args[1] ?? "status";
    const reply = action === "start"
      ? await daemonStart(!args.includes("--no-wait"))
      : action === "status" || action === "stop"
        ? (await daemonRequest({ op: action }, 10_000)) ?? { ok: false, error: "tellatio daemon not running" }
        : { ok: false, error: "usage: tellatio daemon start [--no-wait] | status | stop" };
    process.stdout.write(JSON.stringify(reply) + "\n");
    process.exit(reply["ok"] ? 0 : 3);
  }
  if (process.env["TELLATIO_DAEMON"] !== "0" && args.length >= 2 && !args[0].startsWith("-") && args[0] !== "daemon" && (await viaDaemon(args))) return;
  if (process.env["TELLATIO_DAEMON_ONLY"] === "1") {
    // Unattended callers: fail fast instead of a 1Password prompt nobody will approve.
    process.stdout.write(JSON.stringify({ code: "TELLATIO_DAEMON_UNAVAILABLE", message: daemonSkipReason || "not a daemon command" }) + "\n");
    process.exit(3);
  }
  checkIntegrity();
  if (args.length === 1 && args[0] === "--check-integrity") {
    process.stdout.write("Tellatio integrity check passed; no credentials resolved\n");
    return;
  }
  const { command, env } = secretRun(args);
  process.umask(0o077);
  const r = spawnSync(command[0], command.slice(1), { cwd: ROOT, env, stdio: "inherit" });
  process.exit(r.status ?? 1);
}

main(process.argv.slice(2)).catch((err: unknown) => {
  // Never print config contents or credential-shaped exception text.
  process.stderr.write(err instanceof Preflight ? `Tellatio security preflight failed: ${err.message}\n`
    : "Tellatio security preflight failed; review launcher/runtime/configuration before unlocking secrets\n");
  process.exit(1);
});
