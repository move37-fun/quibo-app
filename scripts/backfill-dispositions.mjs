#!/usr/bin/env node
/* eslint-disable no-console -- CLI script: console output is the interface. */
/**
 * Backfill EXISTING group answers into per-line `transaction_dispositions` rows.
 *
 * Task 6 of this plan started writing a `transaction_dispositions` row per
 * line whenever a group-scoped answer is saved, and Task 7 made
 * `applyAnswers` prefer those rows over the group answer once a lead has any.
 * Neither backfills a lead who answered BEFORE this branch: that lead holds
 * group answers in `live_question_answers` and nothing in
 * `transaction_dispositions`, so `listDispositions()` returns an empty map for
 * them and the claim path falls all the way back to the group-answer reading
 * it exists to retire. This script closes that gap, once, for every lead who
 * already answered.
 *
 * PURE CORE, THIN CLI. `planBackfill(answers, groups, existing)` is a plain
 * function with no I/O — it is what scripts/backfill-dispositions.test.ts
 * exercises directly, with no database in the loop. `main()` below is the
 * only part that talks to Supabase: per lead, it reads every group-scoped
 * answer, the merchant groups from that lead's newest reconciled batch, and
 * the dispositions already on file, then calls `planBackfill` and writes
 * whatever it returns.
 *
 * ⚠️ WHY THIS QUERIES SUPABASE DIRECTLY, NOT THROUGH `getLiveQuestionStore` /
 * `getDispositionStore` / `loadCaseProposals`. All three resolve through
 * `lib/supabase/server.ts`, which imports the `server-only` package — a
 * Next.js build-time marker that is not an installed dependency at all
 * outside Next's own bundler (confirmed: running any of them under `tsx`
 * throws `Cannot find module 'server-only'` at import time, before any code
 * runs). Every other standalone ops script in this repo
 * (`backfill-whatsapp.mjs`, `import-lead-cohort.ts`, `read-signup-batch.mts`)
 * already works around exactly this by building its own `createClient` and
 * querying tables directly; this script follows that same, already-
 * established pattern rather than reintroducing a crash the others were
 * written to avoid.
 *
 * HOUSE CONTRACT FOR A WRITING OPS SCRIPT (see import:lead-cohort):
 *  - writes to the CONFIGURED Supabase project — point env at quibo-test for
 *    development;
 *  - the host it reads from AND writes to is printed before anything else;
 *  - `DRY_RUN` previews by DEFAULT — nothing is written unless `DRY_RUN=0` is
 *    given explicitly. This is the OPPOSITE default from `backfill-whatsapp.mjs`
 *    (which writes unless `DRY_RUN=1`), chosen deliberately here: that script
 *    upserts on a unique key, so a live re-run is harmless, while
 *    `transaction_dispositions` is append-only, so a bad backfill cannot be
 *    corrected by re-running it — only added to. The stricter default is the
 *    right one for a write with no undo.
 *
 * ⚠️ Never paste `<angle brackets>` into zsh when documenting an invocation:
 * `<file>` is read as input redirection, not a placeholder.
 *
 * Env (from .dev.vars or the environment): SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY.
 *
 * Usage:
 *   npm run backfill:dispositions            # DRY RUN — reports the plan only
 *   DRY_RUN=0 npm run backfill:dispositions  # writes for real
 */

import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";
import {
  assessBatchForGrouping,
  summarizeParsedFiles,
} from "@/lib/bank-statements/parsed-status";
import { workUsePercentFromAnswer } from "@/lib/dispositions/work-use";
import { candidateLinesForVerdict } from "@/lib/expense-categorize/candidate-lines";
import { groupCandidates } from "@/lib/expense-categorize/merchant";
import { groupScopedMerchantKey } from "@/lib/expense-form/answer-scope";
import { dispositionKeys } from "@/lib/expense-form/scope";

/**
 * The `rule_version` stamp a backfilled row carries. Distinct from a live
 * write's real `EXPENSE_FORM_RULE_VERSION` because `listAnswers()`/the raw
 * `live_question_answers` row give back the `Answer` only — the rule version
 * each historical answer was actually given under is not stored on it and
 * cannot be recovered here. A visibly different stamp also makes a backfilled
 * row identifiable later without a new column.
 */
const BACKFILL_RULE_VERSION = "backfill-task8";

/** Supabase project refs, so the printed host names the environment, not just the URL. */
const LIVE_PROJECT_REF = "symmsokstcriudmhjdna";
const TEST_PROJECT_REF = "jrfyfzmvrepjnlefimwm";

function loadDevVars() {
  const path = ".dev.vars";
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    let val = m[2].trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!(m[1] in process.env)) process.env[m[1]] = val;
  }
}

function describeHost(url) {
  if (url.includes(LIVE_PROJECT_REF)) return "LIVE (quibo-live)";
  if (url.includes(TEST_PROJECT_REF)) return "TEST (quibo-test)";
  return "UNKNOWN PROJECT — check this before trusting anything below";
}

/**
 * The pure core.
 *
 * `answers` — every group-scoped `Answer` this lead has ever given, in
 * chronological (oldest-first) order. A later occurrence of the same
 * `questionId` overwrites an earlier one, matching `listAnswers()`'s own
 * latest-per-question-id contract — see the note below on why this still
 * needs doing here even though a real `listAnswers()` read never contains a
 * duplicate.
 *
 * `groups` — the `MerchantGroup[]` those answers are about, from the lead's
 * newest reconciled statement batch (grouping happens in TypeScript, not
 * SQL — see the module header).
 *
 * `existing` — this lead's CURRENT dispositions, keyed by `lineKey`, exactly
 * as `DispositionStore.listDispositions()` returns them. A line already in
 * this map is skipped: the table is append-only, so "skip" is the only legal
 * response to "already decided" — never an update.
 *
 * Returns the disposition rows this backfill would write, missing only the
 * per-lead/per-batch fields (`leadId`, `profileId`, `batchId`, `ruleVersion`)
 * that `main()` fills in once per lead below — `planBackfill` itself never
 * sees a lead id, so it stays testable with no database and no lead context
 * at all.
 */
export function planBackfill(answers, groups, existing) {
  // Latest-per-question-id, forward fold: a later occurrence of the same id
  // simply overwrites an earlier one. This is the SAME fold the live
  // dual-write already does (`app/api/dashboard/answers/route.ts`'s
  // `answersById`), and it is what makes a duplicate question id safe to pass
  // in at all — `listAnswers()` never actually produces one, but this keeps
  // `planBackfill` correct even if a future caller concatenates two reads.
  const answersById = new Map();
  for (const answer of answers) {
    answersById.set(answer.questionId, answer);
  }

  // Bucket every group-scoped answer by merchant key, through the SAME
  // accessor the live write and the staleness filter use
  // (lib/expense-form/answer-scope.ts `groupScopedMerchantKey`) — never a
  // second, hand-kept notion of which question ids are group-scoped. That
  // module's own doc records exactly this failure mode once already:
  // `confirm_batch:` went missing from one of two hand-kept copies of the
  // prefix list.
  const byMerchant = new Map();
  for (const answer of answersById.values()) {
    const merchantKey = groupScopedMerchantKey(answer.questionId);
    if (merchantKey === null) continue; // case-level or per-vehicle: no group to fan out over
    const bucket = byMerchant.get(merchantKey);
    if (bucket) bucket.push(answer);
    else byMerchant.set(merchantKey, [answer]);
  }

  const plan = [];
  for (const group of groups) {
    const bucket = byMerchant.get(group.merchantKey);
    if (!bucket) continue; // never answered at group level: nothing to backfill

    // Production's `decidingAnswer` (lib/live-questions/effective-category.ts)
    // picks the category-answer KIND off the proposal's CURRENT
    // `outcome.kind` — `proposed` reads confirm_batch/confirm_group,
    // `never_allowable` reads deny_list_correction — and those are mutually
    // exclusive by construction: an outcome has exactly one kind, so exactly
    // one of the two question ids was ever asked at a time. This backfill has
    // no Proposal to consult (by the same standing ruling as the
    // category-null skip below), so it cannot re-derive which kind is
    // CURRENT. If a merchant's proposal outcome changed after the customer
    // answered under the old one (e.g. re-categorised from `proposed` to
    // `never_allowable`), BOTH a confirm_* and a deny_list_correction answer
    // can be on file for the same group, and picking either one risks
    // writing the STALE category rather than merely skipping — a wrong
    // disposition, not an absent one. So: more than one competing kind means
    // skip, never guess.
    const categoryAnswers = bucket.filter(
      (a) =>
        a.kind === "confirm_batch" ||
        a.kind === "confirm_group" ||
        a.kind === "deny_list_correction",
    );
    if (categoryAnswers.length === 0) continue; // only a narrowing answer on file, with no category ever decided
    if (categoryAnswers.length > 1) {
      console.warn(
        `[backfill] skipping ${group.merchantKey}: competing category answers (${categoryAnswers
          .map((a) => a.kind)
          .join(", ")}) with no proposal to pick between`,
      );
      continue;
    }
    const [categoryAnswer] = categoryAnswers;

    // The two reasons the live dual-write can name directly off a
    // group-scoped answer's own kind, with no Proposal in hand — see
    // route.ts's identical branch.
    const exclusionReason =
      (categoryAnswer.kind === "confirm_batch" ||
        categoryAnswer.kind === "confirm_group") &&
      !categoryAnswer.accepted
        ? "declined"
        : categoryAnswer.kind === "deny_list_correction" &&
            categoryAnswer.category === null
          ? "never_allowable"
          : null;

    if (exclusionReason === null && categoryAnswer.category === null) {
      // Accepted with NO explicit override. The live write falls back to
      // `proposal.outcome.category` here (`effectiveCategory`); this backfill
      // has no Proposal to fall back on — it only ever sees stored answers,
      // never `categorize_proposals`. Skip rather than guess: a fabricated
      // category would misfile a claim outright, whereas a group this
      // backfill misses simply stays claimable through the group-answer path
      // (retired only once Stage 3 of this plan lands) until a targeted fix
      // or a fresh answer supplies it.
      console.warn(
        `[backfill] skipping ${group.merchantKey}: accepted with no explicit category and no proposal to fall back on`,
      );
      continue;
    }

    const category = exclusionReason ? null : categoryAnswer.category;

    // A narrower work-use answer — group_work_amount ("Some for work") or
    // apportionment (a private-use split) — always wins over the bare
    // confirm/deny_list_correction default, because it is by construction
    // the NEWER, more specific figure (work-use.ts's own doc: "a later
    // group_work_amount/apportionment answer for the same group always lands
    // as a newer row ... this default is never the last word once a subbie
    // narrows it").
    const workUseAnswer =
      bucket.find(
        (a) => a.kind === "group_work_amount" || a.kind === "apportionment",
      ) ?? categoryAnswer;

    // ⛔ THE INVERSION GUARD lives in this one import — see work-use.ts.
    // `apportionment` stores PRIVATE use and must be inverted;
    // `group_work_amount` is already a work figure and must not be. A second,
    // hand-kept copy of this logic here is exactly what the controller
    // ruling on this task forbids.
    const workUsePercent = workUsePercentFromAnswer(
      workUseAnswer,
      group.totalPence,
    );

    for (const lineKey of dispositionKeys(group.lines)) {
      // APPEND-ONLY table: a line that already has a disposition keeps it.
      // "Skip" is the only legal response — there is no update on this table.
      if (existing.has(lineKey)) continue;
      plan.push({
        lineKey,
        merchantKey: group.merchantKey,
        category,
        workUsePercent,
        exclusionReason,
        decidedBy: "bulk",
      });
    }
  }
  return plan;
}

/** Every distinct lead id that has ever answered a live question. */
async function loadCandidateLeadIds(supabase) {
  const { data, error } = await supabase
    .from("live_question_answers")
    .select("lead_id");
  if (error) {
    throw new Error(`live_question_answers read failed: ${error.message}`);
  }
  return [...new Set((data ?? []).map((row) => row.lead_id))];
}

/**
 * This lead's answers, OLDEST FIRST — the order `planBackfill`'s forward fold
 * assumes. `listAnswers()` itself walks newest-first internally and keeps the
 * first sighting per question id; ascending order plus "last write wins"
 * here reaches the identical result without needing to invert the fold.
 */
async function loadAnswers(supabase, leadId) {
  const { data, error } = await supabase
    .from("live_question_answers")
    .select("answer, answered_at, seq")
    .eq("lead_id", leadId)
    .order("answered_at", { ascending: true })
    .order("seq", { ascending: true });
  if (error) {
    console.error(`[read-failed] ${leadId}: answers — ${error.message}`);
    return null;
  }
  return (data ?? []).map((row) => row.answer);
}

/** This lead's CURRENT dispositions, keyed by lineKey — same reduction as `DispositionStore.listDispositions`. */
async function loadExistingDispositions(supabase, leadId) {
  const { data, error } = await supabase
    .from("transaction_dispositions")
    .select("line_key")
    .eq("lead_id", leadId);
  if (error) {
    console.error(`[read-failed] ${leadId}: dispositions — ${error.message}`);
    return null;
  }
  // Only presence matters to `planBackfill` (it just skips a decided line),
  // so the map holds `true` rather than reconstructing the full `Disposition`
  // shape this script never needs.
  return new Map((data ?? []).map((row) => [row.line_key, true]));
}

/**
 * The merchant groups from this lead's newest bank-statement batch, grouped
 * exactly as the live categorise/questions path does (`groupCandidates` over
 * `candidateLinesForVerdict`), or a reason there is nothing to group yet.
 */
async function loadNewestBatchGroups(supabase, leadId) {
  const { data: batches, error: batchErr } = await supabase
    .from("bank_statement_uploads")
    .select("id, files")
    .eq("lead_id", leadId)
    .order("uploaded_at", { ascending: false })
    .limit(1);
  if (batchErr) {
    console.error(`[read-failed] ${leadId}: batches — ${batchErr.message}`);
    return { kind: "unavailable" };
  }
  const batch = batches?.[0];
  if (!batch) return { kind: "none" };

  const { data: parsedRows, error: parsedErr } = await supabase
    .from("parsed_statements")
    .select("file_path, recon_code, detail, parsed, source_type, parsed_at")
    .eq("batch_id", batch.id);
  if (parsedErr) {
    console.error(
      `[read-failed] ${leadId}: parsed_statements — ${parsedErr.message}`,
    );
    return { kind: "unavailable" };
  }

  const { data: heldRows, error: heldErr } = await supabase
    .from("statement_file_decisions")
    .select("file_path, source_type, decided_at")
    .eq("batch_id", batch.id)
    .eq("action", "hold");
  if (heldErr) {
    console.error(
      `[read-failed] ${leadId}: statement_file_decisions — ${heldErr.message}`,
    );
    return { kind: "unavailable" };
  }

  const filePaths = (batch.files ?? []).map((file) => file.path ?? null);
  const records = (parsedRows ?? []).map((row) => ({
    filePath: row.file_path,
    reconCode: row.recon_code,
    detail: row.detail,
    parsed: row.parsed,
    sourceType: row.source_type,
    parsedAt: row.parsed_at,
  }));
  records.push(
    ...(heldRows ?? []).map((row) => ({
      filePath: row.file_path,
      reconCode: null,
      detail: null,
      parsed: null,
      sourceType: row.source_type,
      parsedAt: row.decided_at,
      outcome: "held",
    })),
  );
  const statuses = summarizeParsedFiles(filePaths, records);
  const verdict = assessBatchForGrouping(statuses);
  if (verdict.kind !== "ready") return { kind: "not_ready" };

  const groups = groupCandidates(candidateLinesForVerdict(verdict));
  return { kind: "ready", groups, batchId: batch.id };
}

function toDispositionRow(input) {
  return {
    lead_id: input.leadId,
    profile_id: input.profileId,
    batch_id: input.batchId,
    line_key: input.lineKey,
    merchant_key: input.merchantKey,
    category: input.category,
    work_use_percent: input.workUsePercent,
    exclusion_reason: input.exclusionReason,
    decided_by: input.decidedBy,
    rule_version: input.ruleVersion,
  };
}

async function main() {
  loadDevVars();
  // ⚠️ DRY RUN IS THE DEFAULT. Only the literal string "0" turns writing on —
  // unset, "1", or anything else previews.
  const dryRun = process.env.DRY_RUN !== "0";

  const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    console.error(
      "Missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY (.dev.vars).",
    );
    process.exit(1);
  }

  console.log(`Host: ${SUPABASE_URL}`);
  console.log(`Environment: ${describeHost(SUPABASE_URL)}`);
  console.log(`Mode: ${dryRun ? "DRY RUN (no writes)" : "LIVE WRITE"}`);

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const leadIds = await loadCandidateLeadIds(supabase);
  console.log(`${leadIds.length} lead(s) have ever answered a live question.`);

  const rowsByLead = new Map();
  let totalPlanned = 0;
  let leadsSkippedOnRead = 0;
  let leadsNotReady = 0;

  for (const leadId of leadIds) {
    const answers = await loadAnswers(supabase, leadId);
    const existing =
      answers && (await loadExistingDispositions(supabase, leadId));
    if (answers === null || existing === null) {
      leadsSkippedOnRead++;
      continue;
    }

    const batchResult = await loadNewestBatchGroups(supabase, leadId);
    if (batchResult.kind === "unavailable") {
      leadsSkippedOnRead++;
      continue;
    }
    if (batchResult.kind === "none" || batchResult.kind === "not_ready") {
      // Genuinely nothing to group yet (no batch, or one that hasn't
      // reconciled/been categorised) — not an error, just nothing to backfill
      // for this lead right now.
      leadsNotReady++;
      continue;
    }

    const planned = planBackfill(answers, batchResult.groups, existing);
    if (planned.length === 0) continue;

    rowsByLead.set(
      leadId,
      planned.map((row) => ({
        ...row,
        leadId,
        // NEVER BACKFILLED — same rule as the live write (see store.ts):
        // stamping a profile onto a decision made before that identity was
        // ever recorded would be manufacturing attribution after the fact.
        // `listAnswers`/the raw row never carried one for us to recover.
        profileId: null,
        batchId: batchResult.batchId,
        ruleVersion: BACKFILL_RULE_VERSION,
      })),
    );
    totalPlanned += planned.length;
  }

  console.log(
    `Plan: ${totalPlanned} disposition row(s) across ${rowsByLead.size} lead(s). ` +
      `${leadsNotReady} lead(s) have no reconciled batch yet; ` +
      `${leadsSkippedOnRead} lead(s) skipped on a read failure.`,
  );

  if (dryRun) {
    console.log("DRY_RUN — not writing. Set DRY_RUN=0 to write for real.");
    return;
  }

  let leadsWritten = 0;
  let leadsFailed = 0;
  for (const [leadId, rows] of rowsByLead) {
    // One insert per LEAD, not one for the whole run: `saveDispositions`'
    // atomicity guarantee is scoped to one bulk write, and a single failure
    // partway through every lead in the batch must not roll back leads
    // already written — each lead's backfill stands on its own.
    const { error } = await supabase
      .from("transaction_dispositions")
      .insert(rows.map(toDispositionRow));
    if (error) {
      console.error(`[write-failed] ${leadId}: ${error.message}`);
      leadsFailed++;
      continue;
    }
    leadsWritten++;
  }
  console.log(
    `Wrote dispositions for ${leadsWritten} lead(s); ${leadsFailed} failed.`,
  );
}

const isMain =
  process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
