import { Api, utils } from "telegram";
import { readBigIntFromBuffer } from "telegram/Helpers";

export function historyRequest(peer: Api.TypeInputPeer, limit: number, offsetId: number) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(offsetId) || offsetId < 0 || offsetId > 2147483647) {
    throw new Error("Coverage pages require limit 1..100 and a nonnegative Telegram message offset");
  }
  return new Api.messages.GetHistory({ peer, limit, offsetId, offsetDate: 0, addOffset: 0, maxId: 0, minId: 0, hash: readBigIntFromBuffer(Buffer.alloc(8)) });
}

export function historyPage(request: Api.messages.GetHistory, response: Api.messages.TypeMessages,
  allowed: (message: Api.Message | Api.MessageService) => boolean, serialize: (message: Api.Message | Api.MessageService) => unknown) {
  if (response instanceof Api.messages.MessagesNotModified || ("inexact" in response && response.inexact)
      || response.messages.length > request.limit) throw new Error("History coverage is unavailable");
  const peer = utils.getPeerId(request.peer);
  const visible: (Api.Message | Api.MessageService)[] = [];
  let filtered = 0, unavailable = 0, offset = request.offsetId, date: number | undefined;
  for (const message of response.messages) {
    if (message instanceof Api.MessageEmpty) { unavailable++; continue; }
    if (!Number.isInteger(message.id) || message.id <= 0 || (offset !== 0 && message.id >= offset)
        || !Number.isInteger(message.date) || message.date <= 0 || (date !== undefined && message.date > date)
        || utils.getPeerId(message.peerId) !== peer) throw new Error("History coverage ordering or peer mismatch");
    offset = message.id; date = message.date;
    if (!allowed(message)) filtered++;
    else visible.push(message);
  }
  return {
    coverage: { format: 1, method: "messages.getHistory", peer, offset_id: request.offsetId, limit: request.limit,
      raw_count: response.messages.length, filtered_count: filtered, unavailable_count: unavailable,
      exhausted: response.messages.length === 0 },
    messages: visible.map(serialize),
  };
}
