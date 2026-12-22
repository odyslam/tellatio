import { Api, TelegramClient } from "telegram";

const AUTHORIZATION = "selected-day-media-in-memory-no-files";
const FORMATS = new Set(["image/jpeg", "image/png", "audio/ogg", "application/pdf", "text/plain"]);
export interface MediaRequest { formats: string[]; file_bytes: number; budget_bytes: number; since: number; until: number }
const failed = () => new Error("Ephemeral attachment unavailable, denied, changed, unsupported or over budget; no media file was saved");
export function mediaRequest(raw: string | undefined, coverage: boolean): MediaRequest | undefined {
  if (raw === undefined) return undefined;
  if (!coverage || process.env.TELLATIO_EPHEMERAL_MEDIA_AUTHORIZE !== AUTHORIZATION) throw failed();
  let value: MediaRequest;
  try { value = JSON.parse(raw); } catch { throw failed(); }
  if (!value || typeof value !== "object" || Object.keys(value).sort().join() !== "budget_bytes,file_bytes,formats,since,until"
    || !Array.isArray(value.formats) || !value.formats.length || value.formats.some(f => !FORMATS.has(f)) || new Set(value.formats).size !== value.formats.length
    || !Number.isSafeInteger(value.file_bytes) || value.file_bytes <= 0 || !Number.isSafeInteger(value.budget_bytes) || value.budget_bytes < 0
    || !Number.isSafeInteger(value.since) || value.since < 0 || value.since % 86400 !== 0 || value.until - value.since !== 86400 || value.until > Date.now() / 1000) throw failed();
  return value;
}
export async function historyAttachments(client: Pick<TelegramClient, "downloadMedia">, messages: (Api.Message | Api.MessageService)[], rows: Record<string, unknown>[], request: MediaRequest): Promise<void> {
  let left = request.budget_bytes;
  try {
    for (const row of rows) {
      const message = messages.find(m => m.id === row.id);
      if (!(message instanceof Api.Message) || message.date < request.since || message.date >= request.until) continue;
      const media = message.media;
      if (!(media instanceof Api.MessageMediaPhoto || media instanceof Api.MessageMediaDocument)) continue;
      if (message.noforwards || media.ttlSeconds !== undefined || media.spoiler) throw failed();
      let size: number, mime: string, id: string, kind: string, thumb: Api.TypePhotoSize | undefined;
      if (media instanceof Api.MessageMediaPhoto) {
        const photo = media.photo;
        if (!(photo instanceof Api.Photo) || photo.videoSizes?.length) throw failed();
        const sizes = photo.sizes.filter((s): s is Api.PhotoSize | Api.PhotoSizeProgressive => s instanceof Api.PhotoSize || s instanceof Api.PhotoSizeProgressive);
        const bytes = (s: Api.PhotoSize | Api.PhotoSizeProgressive) => s instanceof Api.PhotoSize ? s.size : Math.max(...s.sizes);
        if (!sizes.length || sizes.some(s => !Number.isSafeInteger(bytes(s)) || bytes(s) <= 0 || !Number.isSafeInteger(s.w) || !Number.isSafeInteger(s.h) || s.w <= 0 || s.h <= 0 || !Number.isSafeInteger(s.w * s.h))) throw failed();
        thumb = sizes.reduce((a,b) => a.w * a.h > b.w * b.h || (a.w * a.h === b.w * b.h && bytes(a) >= bytes(b)) ? a : b);
        size = bytes(thumb); mime = "image/jpeg"; id = photo.id.toString(); kind = "photo";
      } else {
        const doc = media.document;
        if (!(doc instanceof Api.Document) || media.video || media.round || media.altDocuments?.length) throw failed();
        size = Number(doc.size.toString()); mime = doc.mimeType; id = doc.id.toString(); kind = "file";
        for (const attribute of doc.attributes) {
          if (attribute instanceof Api.DocumentAttributeAudio && attribute.voice && mime === "audio/ogg") kind = "voice";
          else if (!(attribute instanceof Api.DocumentAttributeFilename || attribute instanceof Api.DocumentAttributeImageSize)) throw failed();
        }
        if ((mime === "audio/ogg") !== (kind === "voice")) throw failed();
      }
      if (!request.formats.includes(mime) || !Number.isSafeInteger(size) || size <= 0 || size > request.file_bytes || size > left) throw failed();
      const chunks: Buffer[] = [];
      let count = 0, closed = false;
      const writer = {
        write(chunk: Buffer) {
          if (closed || !Buffer.isBuffer(chunk) || count + chunk.length > size) throw failed();
          count += chunk.length; chunks.push(Buffer.from(chunk));
        },
        close() { closed = true; },
      };
      // Pass the media object, not a message: do not refresh an expired file reference by silently rereading history.
      await client.downloadMedia(media, { outputFile: writer, thumb });
      closed = true;
      if (count !== size) throw failed();
      left -= count;
      row.mediaEvidence = { format: 1, kind: "attachment", id, media_kind: kind, mime, bytes: count, data: Buffer.concat(chunks, count).toString("base64") };
    }
  } catch { throw failed(); }
}
