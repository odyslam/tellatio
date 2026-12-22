// Kernel views of process identity on macOS, via libSystem (bun:ffi).
// Used by the daemon to decide which caller may use it; never trusts anything the
// caller says about itself.
import { dlopen, FFIType, ptr } from "bun:ffi";

const SOL_LOCAL = 0;
const LOCAL_PEERPID = 0x002;
const CS_OPS_STATUS = 0;
const CS_OPS_TEAMID = 14;
const CS_VALID = 0x1;
const PROC_PIDTBSDINFO = 3;
const BSDINFO_SIZE = 136; // sizeof(struct proc_bsdinfo); pbi_start_tvsec at 120, tvusec at 128

const lib = dlopen("/usr/lib/libSystem.B.dylib", {
  getsockopt: { args: [FFIType.i32, FFIType.i32, FFIType.i32, FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
  responsibility_get_pid_responsible_for_pid: { args: [FFIType.i32], returns: FFIType.i32 },
  csops: { args: [FFIType.i32, FFIType.u32, FFIType.ptr, FFIType.u64], returns: FFIType.i32 },
  proc_pidpath: { args: [FFIType.i32, FFIType.ptr, FFIType.u32], returns: FFIType.i32 },
  proc_pidinfo: { args: [FFIType.i32, FFIType.i32, FFIType.u64, FFIType.ptr, FFIType.i32], returns: FFIType.i32 },
}).symbols;

/** PID of the process on the other end of a connected unix socket (kernel-supplied). */
export function peerPid(fd: number): number | null {
  const pid = new Int32Array(1);
  const len = new Uint32Array([4]);
  return lib.getsockopt(fd, SOL_LOCAL, LOCAL_PEERPID, ptr(pid), ptr(len)) === 0 && pid[0] > 0 ? pid[0] : null;
}

/** The app macOS holds responsible for a process (what 1Password names in "Allow <app>"). */
export function responsiblePid(pid: number): number | null {
  const r = lib.responsibility_get_pid_responsible_for_pid(pid);
  return r > 0 ? r : null;
}

export function pidPath(pid: number): string | null {
  const buf = new Uint8Array(4096);
  const n = lib.proc_pidpath(pid, ptr(buf), buf.length);
  return n > 0 ? new TextDecoder().decode(buf.subarray(0, n)) : null;
}

/** Process start time; changes if the PID is reused. */
export function pidStart(pid: number): string | null {
  const buf = new Uint8Array(BSDINFO_SIZE);
  if (lib.proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, ptr(buf), BSDINFO_SIZE) !== BSDINFO_SIZE) return null;
  const view = new DataView(buf.buffer);
  return `${view.getBigUint64(120, true)}.${view.getBigUint64(128, true)}`;
}

/** Team ID of a RUNNING process whose signature the kernel holds valid; null for
 * unsigned, ad-hoc, invalidated or Apple platform binaries (bare shells, python). */
export function teamId(pid: number): string | null {
  const flags = new Uint32Array(1);
  if (lib.csops(pid, CS_OPS_STATUS, ptr(flags), 4) !== 0 || !(flags[0] & CS_VALID)) return null;
  const buf = new Uint8Array(256);
  if (lib.csops(pid, CS_OPS_TEAMID, ptr(buf), buf.length) !== 0) return null;
  const team = new TextDecoder().decode(buf.subarray(8)).split("\0")[0].trim();
  return team || null;
}
