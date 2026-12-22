import { Api } from "telegram";
import { sanitizeUntrusted } from "../shared/guard";

export function historyMedia(media: Api.TypeMessageMedia | undefined) {
  if (!media || media instanceof Api.MessageMediaEmpty) return undefined;
  if (media instanceof Api.MessageMediaWebPage) {
    const page = media.webpage;
    if (page instanceof Api.WebPageEmpty) return { format: 1, kind: "link_empty", id: page.id.toString(), url: sanitizeUntrusted(page.url || "") };
    if (page instanceof Api.WebPage) return {
      format: 1, kind: "link_ready", id: page.id.toString(), hash: page.hash,
      url: sanitizeUntrusted(page.url), display_url: sanitizeUntrusted(page.displayUrl),
      title: sanitizeUntrusted(page.title || ""), description: sanitizeUntrusted(page.description || ""),
      site: sanitizeUntrusted(page.siteName || ""), author: sanitizeUntrusted(page.author || ""),
      auxiliary_media: !!(page.photo || page.document || page.embedUrl || page.cachedPage),
      attributes: !!page.attributes?.length,
    };
  }
  if (media instanceof Api.MessageMediaPoll) return {
    format: 1, kind: "poll", id: media.poll.id.toString(),
    question: sanitizeUntrusted(media.poll.question.text),
    answers: media.poll.answers.map(a => ({ text: sanitizeUntrusted(a.text.text), option: a.option.toString("hex") })),
    closed: media.poll.closed === true, multiple_choice: media.poll.multipleChoice === true,
    quiz: media.poll.quiz === true, public_voters: media.poll.publicVoters === true,
    close_period: media.poll.closePeriod ?? null, close_date: media.poll.closeDate ?? null,
    minimal: media.results.min === true, total_voters: media.results.totalVoters ?? null,
    results: (media.results.results || []).map(r => ({ option: r.option.toString("hex"), voters: r.voters, chosen: r.chosen === true, correct: r.correct === true })),
    solution: sanitizeUntrusted(media.results.solution || ""),
  };
  return { format: 1, kind: "unsupported" };
}
