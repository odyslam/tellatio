# Explicit history-page coverage

`msg read <peer> --coverage --limit 100 --offset-id 0` returns one raw
`messages.getHistory` page from the existing connection, alongside the usual
sanitized visible messages. No new client, media download or write is introduced.
Normal reads without `--coverage` retain their existing behavior.

The version-one `coverage` object binds the resolved marked peer, requested
`offset_id`, `limit`, raw row count, filtered row count, unavailable row count and
`exhausted` flag. It is response metadata, not a signature or an authorization.
Banned messages still do not appear in `messages`; unavailable rows are counted,
not turned into empty activity. Inexact and not-modified responses fail.

Coverage mode accepts integer limits 1..100 and nonnegative signed-32-bit offsets.
Date and minimum-ID filters are refused. To traverse, use the oldest returned ID
as the next exclusive offset. Check strict descending IDs and nonincreasing dates.
**Short pages are not exhaustion.** Only a raw empty history response sets
`exhausted: true`. A client must reject filtered/unavailable pages for a complete
unfiltered traversal, rather than interpreting their visible rows as complete.
It may stop on an observed timestamp strictly before its inclusive day boundary.

Coverage concerns only history available to this account at read time. It does
not recover deletions, hidden history, media contents or edits after the read,
nor establish account-wide or cross-chat coverage. Repeat reads can detect some
concurrent changes, not provide a Telegram snapshot transaction.

The command still returns message bodies. Consumers requiring ephemeral use must
keep them in memory, never redirect them into logs, transcripts, databases or
shared memory. Review and install the exact reader build through the existing
launcher integrity procedure; do not automatically re-baseline or restart a live
session. An older reader cannot supply this contract.

Offline checks: `pnpm test:cli` and `pnpm build`. The known discovery-catalog
assertion failure of `pnpm test:readonly` is described in `SECURITY.md`.
