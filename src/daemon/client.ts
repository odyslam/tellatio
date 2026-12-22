// Daemon socket client and paths. No FFI here, so it also loads under Node.
import * as fs from "fs";
import * as net from "net";
import * as os from "os";
import * as path from "path";

export const DAEMON_DIR = process.env["TELLATIO_DAEMON_DIR"] || path.join(os.homedir(), ".local", "state", "tellatio");
export const DAEMON_SOCKET = path.join(DAEMON_DIR, "daemon.sock");

type Reply = Record<string, unknown>;

/** One JSON request to the daemon; null if it is not reachable. */
export function daemonRequest(body: Reply, timeoutMs = 10_000): Promise<Reply | null> {
  return new Promise((resolve) => {
    if (!fs.existsSync(DAEMON_SOCKET)) return resolve(null);
    let buf = "";
    let done = false;
    const finish = (r: Reply | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      sock.destroy();
      resolve(r);
    };
    const sock = net.createConnection(DAEMON_SOCKET);
    const timer = setTimeout(() => finish(null), timeoutMs);
    sock.setEncoding("utf8");
    sock.on("connect", () => sock.write(JSON.stringify(body) + "\n"));
    sock.on("data", (d: string) => {
      buf += d;
      const i = buf.indexOf("\n");
      if (i >= 0) {
        try { finish(JSON.parse(buf.slice(0, i))); } catch { finish(null); }
      }
    });
    sock.on("error", () => finish(null));
    sock.on("close", () => finish(null));
  });
}
