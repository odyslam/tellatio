import { TelegramClient } from "telegram";
import type { TelegramClientParams } from "telegram/client/telegramBaseClient";
import { PromisedWebSockets } from "telegram/extensions/PromisedWebSockets";
import { ConnectionTCPObfuscated } from "telegram/network/connection/TCPObfuscated";
import { StringSession } from "telegram/sessions";

// GramJS's Node defaults are TCP even when useWSS is true. Match its browser
// transport explicitly, including initial session routing and later DC changes.
const WEB_DCS = ["pluto", "venus", "aurora", "vesta", "flora"] as const;

function webDC(dcId: number, download = false) {
  if (!Number.isInteger(dcId) || dcId < 1 || dcId > WEB_DCS.length) {
    throw new Error("Unsupported Telegram web data center");
  }
  return {
    id: dcId,
    ipAddress: `${WEB_DCS[dcId - 1]}${download ? "-1" : ""}.web.telegram.org`,
    port: 443,
  };
}

class TelegramWebSocket extends PromisedWebSockets {
  override getWebSocketLink(host: string, port: number, testServers: boolean): string {
    // No arbitrary host, cleartext fallback, proxy, or TLS-verification bypass.
    if (port !== 443 || testServers ||
        !/^(pluto|venus|aurora|vesta|flora)(-1)?\.web\.telegram\.org$/.test(host)) {
      throw new Error("Refusing a non-production Telegram WSS endpoint");
    }
    return super.getWebSocketLink(host, port, false);
  }
}

class WebTelegramClient extends TelegramClient {
  override async getDC(dcId: number, downloadDC = false) {
    return webDC(dcId, downloadDC);
  }
}

export function createCLIClient(
  session: StringSession, apiId: number, apiHash: string, params: TelegramClientParams,
): TelegramClient {
  if (!params.useWSS) return new TelegramClient(session, apiId, apiHash, params);
  if (params.proxy || params.testServers) {
    throw new Error("Telegram web transport requires direct production WSS");
  }
  const dc = webDC(session.dcId);
  // StringSession is in memory only; retain this DC's auth key and never persist
  // or print the serialized session. Saved TCP IPs must not become TLS hosts.
  session.setDC(dc.id, dc.ipAddress, dc.port);
  return new WebTelegramClient(session, apiId, apiHash, {
    ...params,
    useWSS: true,
    connection: ConnectionTCPObfuscated,
    networkSocket: TelegramWebSocket,
  });
}
