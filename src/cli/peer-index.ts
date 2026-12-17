// Match IDs before any entity RPC. Typed peers avoid cross-type numeric collisions.
export function selectIndexedPeer<T>(entries: Iterable<[string, T]>, identifier: string): T | undefined {
  let target = identifier;
  if (/^-100[0-9]+$/.test(target)) target = `channel:${target.slice(4)}`;
  else if (/^-[0-9]+$/.test(target)) target = `chat:${target.slice(1)}`;
  const typed = /^(user|chat|channel):[0-9]+$/.test(target);
  if (!typed && !/^[0-9]+$/.test(target)) return undefined;
  const matches = new Map<string, T>();
  for (const [key, peer] of entries) {
    if (typed ? key === target : key.slice(key.indexOf(":") + 1) === target) matches.set(key, peer);
  }
  if (matches.size > 1) throw new Error("Ambiguous peer ID; use user:, chat: or channel:");
  return matches.values().next().value;
}
