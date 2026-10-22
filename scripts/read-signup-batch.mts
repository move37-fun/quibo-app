#!/usr/bin/env tsx
/**
 * Read the batch of ten against the pre-committed signup-gate decision rule.
 *
 * READ-ONLY. This script issues SELECTs and one admin user listing. It writes
 * nothing, to any table, ever.
 *
 * WHY IT EXISTS. docs/signup-gate-position.md committed a decision rule before
 * the data existed, so that the batch settles where the signup gate sits without
 * re-running the argument. That only works if the numbers are read the same way
 * twice. Traps 1–3 below have each already produced one wrong reading, so each is
 * enforced here rather than left to whoever writes the query next time. Trap 4 is a
 * different animal — it invalidates the rule's QUESTION rather than the arithmetic,
 * so it can only be printed, not enforced:
 *
 *   1. THE EVENTS COUNT FROM THE DEPLOY, NOT FROM WHEN THE ADS SWITCHED ON, and
 *      neither is backfillable. The conversion window therefore starts at the
 *      instrumentation deploy by default, so numerator and denominator share one
 *      window; leads captured before it are reported separately as excluded
 *      rather than silently diluting the rate. `--since` widens it deliberately.
 *   2. THE IMPORTED JULY COHORT IS EXCLUDED. Those leads were CSV-imported, never
 *      passed through the calculator, and so were never OFFERED an account.
 *      Counting them produces a fake 0%.
 *   3. INTERNAL ROWS ARE EXCLUDED. Our own walk-throughs and the 21 Aug rehearsal
 *      are not customers. `payments` and `return_authorizations` likewise do not
 *      start at 0 — each holds one rehearsal row — so anyone counting off a raw
 *      count(*) over-reports by one.
 *   4. ⚠️ THE CAPTURE → ACCOUNT RATIO NO LONGER MEASURES INTENT (7 Sep 2026), so
 *      the pre-committed rule's verdict is VOID. `POST /api/leads` provisions the
 *      account on every successful insert (lib/leads/provision.ts), with no subbie
 *      action in between, so the ratio trends to ~100% by construction and the
 *      lookup will keep answering "not the constraint" whatever anyone does. The
 *      surviving intent signal is `account_prompt_shown` → `account_prompt_clicked`,
 *      which this script also prints. Unlike traps 1–3 this one CANNOT be enforced
 *      in code — the numbers are all correct, it is the question that changed — so
 *      it is printed beside every verdict instead. The rule NEEDS RE-DECIDING BY A
 *      HUMAN before the next batch is read; see docs/signup-gate-position.md.
 *   5. ⚠️ THAT SURVIVING SIGNAL HAS NO PRODUCER EITHER (14 Sep 2026). Stage 1 deleted
 *      `DoneStep`, the only thing that ever fired `account_prompt_shown` /
 *      `account_prompt_clicked`, though the event names stay defined in
 *      lib/analytics/track.ts, unfired, for a later stage to reuse. Both counts below
 *      will print 0 until that screen is rebuilt; that is the gap working as intended,
 *      not a query bug.
 *
 * ⚠️ IT PRINTS THE HOST IT READ, and you must check it. The secret is
 * per-environment, and a confident answer off quibo-test says nothing whatever
 * about the live batch — that exact substitution has already been made once on
 * this codebase (see the relative-URL probe entry in CLAUDE.md's corrections).
 *
 * Env (from .dev.vars or the environment): SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY.
 *
 * Usage:
 *   npm run read:signup-batch
 *   npm run read:signup-batch -- --since 2026-08-24
 *   npm run read:signup-batch -- --window-days 7
 */

import { existsSync, readFileSync } from "node:fs";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { INTERNAL_COHORT, LEGACY_FREE_COHORT } from "../config/billing";
import { normalizeLeadEmail, readBatch } from "../lib/analytics/signup-batch";

/** Supabase project refs, so the output can name the environment, not just the host. */
const LIVE_PROJECT_REF = "symmsokstcriudmhjdna";
const TEST_PROJECT_REF = "jrfyfzmvrepjnlefimwm";

/**
 * Cohorts that are never part of the batch denominator: the CSV-imported July
 * leads (never offered an account) and our own internal walk-throughs.
 */
const EXCLUDED_COHORTS: readonly string[] = [
  LEGACY_FREE_COHORT,
  INTERNAL_COHORT,
];

/** The two events that only exist once the instrumentation has been deployed. */
const INSTRUMENTATION_EVENTS = ["page_view", "account_prompt_shown"];

function loadDevVars(): void {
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

function parseArgs(argv: string[]): Record<string, string | true> {
  const args: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    args[key] = next === undefined || next.startsWith("--") ? true : next;
    if (typeof args[key] === "string") i++;
  }
  return args;
}

function fail(message: string): never {
  console.error(`\n✗ ${message}\n`);
  process.exit(1);
}

/** Mask an address for terminal output — enough to spot a rehearsal, not a dump of PII. */
function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  if (!domain) return "***";
  const head = local.slice(0, 2);
  return `${head}${"*".repeat(Math.max(1, local.length - 2))}@${domain}`;
}

/** Name the environment from the Supabase URL, so a test read can't pass for a live one. */
function describeHost(url: string): string {
  if (url.includes(LIVE_PROJECT_REF)) return "LIVE (quibo-live)";
  if (url.includes(TEST_PROJECT_REF)) return "TEST (quibo-test)";
  return "UNKNOWN PROJECT — check this before trusting anything below";
}

type LeadRow = {
  id: string;
  email: string | null;
  cohort: string | null;
  created_at: string;
};

/** Every auth user, paged; returns email → { createdAt, provider }. */
async function loadAccounts(
  supabase: SupabaseClient,
): Promise<Map<string, { createdAt: string; provider: string }>> {
  const accounts = new Map<string, { createdAt: string; provider: string }>();
  for (let page = 1; ; page++) {
    const { data, error } = await supabase.auth.admin.listUsers({
      page,
      perPage: 1000,
    });
    if (error) fail(`Could not list auth users: ${error.message}`);
    const users = data?.users ?? [];
    for (const user of users) {
      if (!user.email) continue;
      accounts.set(normalizeLeadEmail(user.email), {
        createdAt: user.created_at,
        provider:
          (user.app_metadata as { provider?: string })?.provider ?? "unknown",
      });
    }
    if (users.length < 1000) break;
  }
  return accounts;
}

async function main(): Promise<void> {
  loadDevVars();
  const args = parseArgs(process.argv.slice(2));

  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    fail("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set (.dev.vars).");
  }

  console.log("\n══ Signup-gate batch reading ══════════════════════════════");
  console.log(`Read from : ${url}`);
  console.log(`Environment: ${describeHost(url)}`);
  console.log("This script is READ-ONLY — it writes nothing.\n");

  const supabase: SupabaseClient = createClient(url, key, {
    auth: { persistSession: false },
  });

  // ── The window ───────────────────────────────────────────────────────────
  // Trap 1: page_view and account_prompt_* exist only from the deploy onward,
  // and cannot be backfilled. Default the window to that boundary so both halves
  // of every rate are measured over the same period.
  const { data: firstInstrumented, error: instrErr } = await supabase
    .from("events")
    .select("created_at, type")
    .in("type", INSTRUMENTATION_EVENTS)
    .order("created_at", { ascending: true })
    .limit(1);
  if (instrErr) fail(`Could not read events: ${instrErr.message}`);

  const deployedAt = firstInstrumented?.[0]?.created_at ?? null;
  const sinceArg = typeof args.since === "string" ? args.since : null;
  const since = sinceArg ?? deployedAt;

  if (!deployedAt) {
    console.log("⚠️  INSTRUMENTATION NOT DEPLOYED YET.");
    console.log(
      "   No page_view or account_prompt_shown row exists, so neither the",
    );
    console.log(
      "   top-of-funnel denominator nor 'saw the CTA and declined' can be",
    );
    console.log(
      "   measured for anything that happened before it ships. Neither is",
    );
    console.log("   backfillable — every day without it is a day lost.\n");
  }
  if (!since) {
    fail(
      "No window start. Instrumentation has not deployed, so pass --since YYYY-MM-DD " +
        "(the date the campaign switched on) to read capture→account anyway.",
    );
  }
  console.log(`Window     : ${since} → now`);
  console.log(
    sinceArg
      ? "  (start given by --since)"
      : "  (start = instrumentation deploy; leads captured before it are excluded below)",
  );

  // ── Denominator: leads captured during the batch ─────────────────────────
  const { data: leadRows, error: leadErr } = await supabase
    .from("leads")
    .select("id, email, cohort, created_at")
    .eq("is_test", false)
    .gte("created_at", since)
    .order("created_at", { ascending: true });
  if (leadErr) fail(`Could not read leads: ${leadErr.message}`);

  const all = (leadRows ?? []) as LeadRow[];
  // Traps 2 and 3: imported and internal rows were never offered an account.
  const excluded = all.filter(
    (row) => row.cohort !== null && EXCLUDED_COHORTS.includes(row.cohort),
  );
  const captured = all.filter(
    (row) =>
      row.email !== null &&
      !(row.cohort !== null && EXCLUDED_COHORTS.includes(row.cohort)),
  );

  // How many leads the window itself dropped — trap 1 made visible rather than
  // folded silently into the rate.
  const { count: leadsBeforeWindow } = await supabase
    .from("leads")
    .select("id", { count: "exact", head: true })
    .eq("is_test", false)
    .lt("created_at", since);

  // ── Numerator: an account against that lead's email ──────────────────────
  const accounts = await loadAccounts(supabase);
  const windowDays =
    typeof args["window-days"] === "string"
      ? Number(args["window-days"])
      : null;

  const converted: { lead: LeadRow; provider: string; lagHours: number }[] = [];
  const unconverted: LeadRow[] = [];
  for (const lead of captured) {
    const account = accounts.get(normalizeLeadEmail(lead.email ?? ""));
    if (!account) {
      unconverted.push(lead);
      continue;
    }
    const lagHours =
      (new Date(account.createdAt).getTime() -
        new Date(lead.created_at).getTime()) /
      3_600_000;
    // A `--window-days` bound is optional because "its reminder window" is not a
    // constant anywhere in the codebase. Unbounded is the honest default; do not
    // invent a threshold here.
    if (windowDays !== null && (lagHours < 0 || lagHours > windowDays * 24)) {
      unconverted.push(lead);
      continue;
    }
    converted.push({ lead, provider: account.provider, lagHours });
  }

  // ── Supporting counts ────────────────────────────────────────────────────
  const counts: Record<string, number> = {};
  for (const type of [
    "page_view",
    "calc_done",
    "lead_captured",
    "account_prompt_shown",
    "account_prompt_clicked",
  ]) {
    const { count } = await supabase
      .from("events")
      .select("id", { count: "exact", head: true })
      .eq("type", type)
      .gte("created_at", since);
    counts[type] = count ?? 0;
  }

  // ── Report ───────────────────────────────────────────────────────────────
  console.log("\n── Funnel in window ───────────────────────────────────────");
  console.log(`page_view              : ${counts.page_view}`);
  console.log(`calc_done              : ${counts.calc_done}`);
  console.log(`lead_captured (events) : ${counts.lead_captured}`);
  console.log(`account_prompt_shown   : ${counts.account_prompt_shown}`);
  console.log(`account_prompt_clicked : ${counts.account_prompt_clicked}`);

  console.log("\n── Denominator ────────────────────────────────────────────");
  console.log(`Leads captured in window, countable : ${captured.length}`);
  console.log(
    `Excluded, imported/internal cohort  : ${excluded.length} (${EXCLUDED_COHORTS.join(", ")})`,
  );
  console.log(
    `Outside the window entirely         : ${leadsBeforeWindow ?? 0} (before ${since})`,
  );

  if (captured.length > 0) {
    console.log(
      "\nCounted leads (masked — check none of these is a rehearsal):",
    );
    for (const lead of captured) {
      const hit = converted.find((c) => c.lead.id === lead.id);
      const mark = hit
        ? `account via ${hit.provider}, +${hit.lagHours.toFixed(1)}h`
        : "no account";
      console.log(
        `  ${lead.created_at}  ${maskEmail(lead.email ?? "")}  [${lead.cohort ?? "NULL"}]  ${mark}`,
      );
    }
  }

  console.log("\n── Capture → account ──────────────────────────────────────");
  const rate = captured.length > 0 ? converted.length / captured.length : 0;
  console.log(
    `${converted.length} of ${captured.length}` +
      (captured.length > 0 ? `  (${(rate * 100).toFixed(1)}%)` : ""),
  );
  if (windowDays !== null) {
    console.log(
      `Bounded to accounts created within ${windowDays} day(s) of capture.`,
    );
  } else {
    console.log(
      "Unbounded: 'reminder window' is not a constant in the codebase, so no\n" +
        "time bound is imposed. Pass --window-days N to apply one deliberately.",
    );
  }
  const byProvider = converted.reduce<Record<string, number>>((acc, c) => {
    acc[c.provider] = (acc[c.provider] ?? 0) + 1;
    return acc;
  }, {});
  console.log(
    `Provider split: ${
      Object.entries(byProvider)
        .map(([p, n]) => `${p} ${n}`)
        .join(", ") || "none"
    }`,
  );

  // ── The lookup ───────────────────────────────────────────────────────────
  const reading = readBatch(converted.length, captured.length);
  console.log("\n══ Pre-committed rule ═════════════════════════════════════");
  // THE VERDICT IS PRINTED WITH ITS OWN REFUTATION, and deliberately after it.
  // Since 7 Sep 2026 the capture → account ratio is manufactured by the code rather
  // than chosen by the subbie, so a bare `shipsNext` line reads as a confident
  // recommendation off a structurally ~100% number. The caveat lives here, not only
  // in docs/signup-gate-position.md, because nobody reads a doc before running an
  // npm script. Nothing computed above changed — only what we say about it.
  console.log(
    "⚠️  VOID SINCE 7 SEP 2026 — DO NOT ACT ON THE VERDICT BELOW.\n" +
      "   POST /api/leads now provisions the account on every successful insert\n" +
      "   (lib/leads/provision.ts), with no subbie action in between, so capture →\n" +
      "   account trends to ~100% for captures after that date, whatever the funnel\n" +
      "   does, so the rule will keep answering 'not the constraint'. A window that\n" +
      "   SPANS the deploy blends both regimes, which is worse than either — and\n" +
      "   comparing this reading with a pre-7-Sep one measures the code change.\n" +
      "   The surviving intent signal is account_prompt_shown → account_prompt_clicked\n" +
      "   in the funnel block above, but as of 14 Sep 2026 (Stage 1) it has NO\n" +
      "   producer either: DoneStep, the only thing that fired it, is deleted, so\n" +
      "   both counts read 0 until a later stage rebuilds the equivalent screen.\n" +
      "   The rule NEEDS RE-DECIDING BY A HUMAN before the\n" +
      "   next batch is read — docs/signup-gate-position.md.\n",
  );
  console.log(`Verdict    : ${reading.verdict}`);
  console.log(`Reading    : ${reading.reading}`);
  console.log(`Ships next : ${reading.shipsNext}`);
  console.log(
    "\nThis is a LOOKUP in docs/signup-gate-position.md, not a fresh argument —\n" +
      "and that document now records the rule as void; see the warning above.",
  );
  if (!deployedAt) {
    console.log(
      "⚠️  Read with the caveat above: the instrumentation is not deployed, so\n" +
        "   'saw the CTA and declined' cannot be told from 'never saw it'.",
    );
  }
  console.log("");
}

main().catch((error) => {
  fail(error instanceof Error ? error.message : String(error));
});
