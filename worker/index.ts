/**
 * The Worker entry.
 *
 * WHY THIS FILE EXISTS AT ALL: OpenNext generates `.open-next/worker.js` exporting
 * only `fetch`, and a Cloudflare cron trigger needs a `scheduled()` handler. A cron
 * declared without one fires into nothing and reports success — the class of silent
 * failure this pipeline keeps producing — so the handler has to live somewhere, and
 * this is the only place it can.
 *
 * IT CONTAINS NO LOGIC. Everything the cron does lives in ./sweep-tick.ts, which is
 * unit-testable without a Worker runtime.
 *
 * ⚠️ THE DURABLE OBJECT RE-EXPORTS ARE NOT DECORATIVE. The generated worker exports
 * DOQueueHandler, DOShardedTagCache and BucketCachePurge. We declare no DO bindings
 * today, so dropping them would appear to work — and would break the moment anyone
 * enables OpenNext's ISR queue or tag cache, with an error pointing at wrangler
 * rather than at this file.
 *
 * THE SAME REASONING APPLIES TO THE DEFAULT EXPORT, so it is SPREAD rather than
 * cherry-picked property by property. Copying out `fetch` alone would appear to work
 * today (the generated default currently exports only `fetch`, and it does not use
 * `this`) and would silently drop any future property — `queue`, `tail` — the moment
 * `@opennextjs/cloudflare` adds one, with the same "looks fine, breaks later" failure
 * shape this file already argues against for the named exports above.
 */
// ts-ignore, NOT ts-expect-error, and the difference is load-bearing. tsconfig sets
// allowJs and excludes only node_modules, so this import RESOLVES once a build has run
// and FAILS before one has. ts-expect-error would therefore be an unused directive —
// itself an error — on any machine that has built, while passing in CI where typecheck
// runs first. ts-ignore is tolerant of both states. The biome-ignore below is required
// because the linter runs the recommended preset, which forbids ts-ignore. (This
// paragraph never spells either pragma with its leading at-sign: Biome's noTsIgnore
// rule matches that text anywhere in a comment, not only on the directive line, and its
// write-mode autofix rewrites the whole attached comment block — including the
// suppressed directive itself — the moment any occurrence here trips it.)
// biome-ignore lint/suspicious/noTsIgnore: the generated entry exists only after a build
// @ts-ignore
import worker from "../.open-next/worker.js";
import { processStatementQueueBatch } from "./statement-queue";
import {
  type SweepEnv,
  sweepExpiredPreparedReturns,
  sweepStalledBatches,
} from "./sweep-tick";

// TS reports an unresolved re-export at the specifier's own line, not at the start of
// the statement — so with three names spread over four lines (below biome's 80-column
// width, which would otherwise collapse them back to one line and defeat this), the
// suppression pair has to sit directly above THAT line, not above "export {".
export {
  BucketCachePurge,
  DOQueueHandler,
  DOShardedTagCache,
  // biome-ignore lint/suspicious/noTsIgnore: as above
  // @ts-ignore
} from "../.open-next/worker.js";

export default {
  // Spread, not `fetch: worker.fetch` — see the header comment on why cherry-picking
  // one property off the generated default export is the same mistake this file
  // already refuses to make for the named DO re-exports above.
  ...worker,
  async queue(
    batch: Parameters<typeof processStatementQueueBatch>[0],
    env: Parameters<typeof processStatementQueueBatch>[1],
  ): Promise<void> {
    await processStatementQueueBatch(batch, env);
  },
  /**
   * Cron trigger — see wrangler.jsonc's `triggers.crons`, and ./sweep-tick.ts for why
   * this goes over HTTP rather than calling the pipeline directly.
   */
  async scheduled(
    event: { scheduledTime?: number },
    env: SweepEnv,
    _ctx: unknown,
  ): Promise<void> {
    await sweepStalledBatches(env);
    await sweepExpiredPreparedReturns(env, event.scheduledTime ?? Date.now());
  },
};
