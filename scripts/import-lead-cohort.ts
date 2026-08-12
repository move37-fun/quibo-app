#!/usr/bin/env tsx
/**
 * Import a lead cohort from a Meta lead-ads export, recording its consent provenance.
 *
 * This is the ONLY supported way to import leads, and it refuses to run without the
 * provenance arguments. That refusal is the point: the First-20 cohort was imported by
 * ad-hoc SQL, which is why 28 production rows carry `consent = true` with no record of
 * where that consent came from. Making provenance a required input means the gap cannot
 * reopen through ordinary use — it is not a matter of remembering.
 *
 * Writes to the CONFIGURED Supabase project via the service-role key (point env at
 * quibo-test for dev). The target host is printed before anything is written, and a real
 * run additionally requires --yes.
 *
 * Idempotent. Each lead is keyed on the platform's own leadgen id, stored in
 * `leads.consent_evidence_ref` under a partial unique index, so:
 *   - already-imported rows are SKIPPED;
 *   - rows that exist but predate provenance (the historical 28) are ADOPTED — matched by
 *     email within the same cohort, and stamped with their evidence id, method and batch.
 *     Existing contact details and consent_at are left alone;
 *   - anything else is INSERTED.
 * Re-running a completed import therefore does nothing at all.
 *
 * Env (from .dev.vars or the environment): SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY.
 * Set DRY_RUN=1 to report the plan without writing.
 *
 * Usage — a new import (mints a batch row):
 *   npm run import:lead-cohort -- \
 *     --csv "Quibo_UK_First20_Leads - facebook_leads.csv" \
 *     --cohort Quibo_UK_First20_Leads \
 *     --platform meta_lead_ads \
 *     --imported-by you@example.com \
 *     --consent-statement-file ./consent-wording.txt \
 *     --consent-statement-source meta_form_definition \
 *     [--privacy-notice-url https://…] [--notes "…"] [--yes]
 *
 * Usage — backfilling a cohort whose batch already exists (e.g. the historical First-20
 * row written by 20260729120000_lead_consent_provenance.sql, which needs only the
 * per-lead evidence ids):
 *   npm run import:lead-cohort -- \
 *     --csv "Quibo_UK_First20_Leads - facebook_leads.csv" \
 *     --cohort Quibo_UK_First20_Leads \
 *     --batch-id <uuid from /admin/lead-imports> [--yes]
 *
 * --batch-id takes NO wording arguments and writes no batch row: the existing batch
 * already records what the cohort was shown, and the table is append-only. It can only
 * stamp rows that already exist — an insert aborts the run, because the batch's row_count
 * could never be corrected to include it.
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { TAX_YEAR } from "../config/tax-rates";
import { parseCsvRecords } from "../lib/csv/parse";
import {
  assertAdoptOnly,
  CohortImportError,
  IMPORTED_SOURCE,
  mapExport,
  planImport,
} from "../lib/leads/cohort-import";

/**
 * The wording sources this script accepts. 'not_captured' is a valid value in the
 * database — the historical batch needs it — but is deliberately NOT offered here: an
 * import happening now has no excuse for not knowing what the form said.
 */
const STATEMENT_SOURCES = [
  "meta_form_definition",
  "operator_attestation",
] as const;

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
    if (next === undefined || next.startsWith("--")) {
      args[key] = true;
    } else {
      args[key] = next;
      i++;
    }
  }
  return args;
}

function fail(message: string): never {
  console.error(`\n✗ ${message}\n`);
  process.exit(1);
}

function requiredArg(
  args: Record<string, string | true>,
  name: string,
  why: string,
): string {
  const value = args[name];
  if (typeof value !== "string" || value.trim().length === 0) {
    fail(`--${name} is required. ${why}`);
  }
  return value.trim();
}

interface BatchRow {
  imported_by: string;
  cohort: string;
  platform: string;
  form_id: string;
  form_name: string;
  campaign_id: string;
  campaign_name: string;
  consent_statement: string;
  consent_statement_source: string;
  privacy_notice_url: string | null;
  export_filename: string;
  export_sha256: string;
  row_count: number;
  notes: string | null;
}

async function main(): Promise<void> {
  loadDevVars();
  const args = parseArgs(process.argv.slice(2));
  const dryRun = process.env.DRY_RUN === "1";

  // ---- provenance arguments: all required, no defaults -------------------------------
  const csvPath = requiredArg(args, "csv", "Path to the lead-ads export.");
  const cohort = requiredArg(args, "cohort", "The campaign/cohort name.");

  /**
   * Backfill mode. Stamps evidence ids onto rows that already belong to an EXISTING batch
   * instead of minting a new one — which is what the historical cohort needs: the batch is
   * already recorded (possibly as 'not_captured'), and the missing piece is only the
   * per-lead ids. Minting a second batch here would orphan the first and quietly replace an
   * honest "wording unknown" with whatever this run asserted.
   *
   * In this mode the wording arguments are not just optional but REJECTED: the batch
   * already carries its own statement and source, the table is append-only, so there is no
   * such thing as restating them. Correcting wording is a superseding batch row, not a
   * backfill.
   */
  const batchIdArg =
    typeof args["batch-id"] === "string" ? args["batch-id"].trim() : null;

  let platform = "";
  let importedBy = "";
  let statement = "";
  let statementSource = "";
  let privacyNoticeUrl: string | null = null;
  let notes: string | null = null;

  if (batchIdArg) {
    for (const rejected of [
      "consent-statement-file",
      "consent-statement-source",
      "platform",
      "imported-by",
      "privacy-notice-url",
      "notes",
    ]) {
      if (args[rejected] !== undefined) {
        fail(
          `--${rejected} cannot be combined with --batch-id. The existing batch already ` +
            `records that, and lead_import_batches is append-only — to change what a ` +
            `cohort was shown, append a superseding batch row instead.`,
        );
      }
    }
  } else {
    platform = requiredArg(
      args,
      "platform",
      "Where consent was collected, e.g. meta_lead_ads.",
    );
    importedBy = requiredArg(
      args,
      "imported-by",
      "Your email — provenance records who ran the import.",
    );
    const statementFile = requiredArg(
      args,
      "consent-statement-file",
      "A file containing the VERBATIM consent wording the form showed. " +
        "Establishing what people agreed to is not optional. (Backfilling an " +
        "already-recorded cohort? Use --batch-id instead.)",
    );
    statementSource = requiredArg(
      args,
      "consent-statement-source",
      `One of: ${STATEMENT_SOURCES.join(", ")}.`,
    );
    if (!(STATEMENT_SOURCES as readonly string[]).includes(statementSource)) {
      fail(
        `--consent-statement-source must be one of: ${STATEMENT_SOURCES.join(", ")} ` +
          `(got "${statementSource}"). An attestation must not be recorded as ` +
          `authoritative.`,
      );
    }

    privacyNoticeUrl =
      typeof args["privacy-notice-url"] === "string"
        ? args["privacy-notice-url"]
        : null;
    notes = typeof args.notes === "string" ? args.notes : null;

    if (!existsSync(statementFile)) {
      fail(`No such consent-statement file: ${statementFile}`);
    }
    statement = readFileSync(statementFile, "utf8").trim();
    if (statement.length === 0) {
      fail(
        `${statementFile} is empty. It must contain the wording shown to the leads — ` +
          `an empty file is not a record of consent.`,
      );
    }
  }

  if (!existsSync(csvPath)) fail(`No such export file: ${csvPath}`);

  // ---- read and map the export -------------------------------------------------------
  const raw = readFileSync(csvPath);
  const sha256 = createHash("sha256").update(raw).digest("hex");
  let mapped: ReturnType<typeof mapExport>;
  try {
    mapped = mapExport(parseCsvRecords(raw.toString("utf8")));
  } catch (error) {
    if (error instanceof CohortImportError) fail(error.message);
    throw error;
  }
  const { identity, leads } = mapped;

  // The named cohort must be the one in the file — otherwise the batch row would
  // describe a cohort these leads do not belong to.
  if (identity.campaignName !== cohort) {
    fail(
      `--cohort is "${cohort}" but the export's campaign_name is ` +
        `"${identity.campaignName}". Refusing to mislabel the batch.`,
    );
  }

  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    fail("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set (.dev.vars).");
  }

  const supabase: SupabaseClient = createClient(url, key, {
    auth: { persistSession: false },
  });

  // In backfill mode, resolve the existing batch first so its provenance is what gets
  // echoed back — the operator needs to see which record they are attaching rows to.
  let existingBatch: Record<string, unknown> | null = null;
  if (batchIdArg) {
    const { data, error } = await supabase
      .from("lead_import_batches")
      .select(
        "id, cohort, platform, form_id, form_name, consent_statement_source, imported_by, imported_at, row_count",
      )
      .eq("id", batchIdArg)
      .maybeSingle();
    if (error) fail(`Could not read batch ${batchIdArg}: ${error.message}`);
    if (!data) fail(`No such batch: ${batchIdArg}`);
    existingBatch = data as Record<string, unknown>;
    // Guard against stamping rows with a batch that describes a different cohort.
    if (String(existingBatch.cohort) !== cohort) {
      fail(
        `Batch ${batchIdArg} is for cohort "${existingBatch.cohort}", not "${cohort}". ` +
          `Refusing to attach these leads to another cohort's provenance.`,
      );
    }
  }

  console.info("");
  console.info(`  cohort            ${cohort}`);
  console.info(`  form              ${identity.formName} (${identity.formId})`);
  console.info(`  campaign          ${identity.campaignId}`);
  console.info(`  export            ${basename(csvPath)}`);
  console.info(`  sha256            ${sha256}`);
  console.info(`  rows              ${leads.length}`);
  if (existingBatch) {
    console.info(`  BACKFILL into     ${String(existingBatch.id)}`);
    console.info(
      `    recorded        ${String(existingBatch.form_name)} · wording: ${String(existingBatch.consent_statement_source)}`,
    );
    console.info(
      `    imported by     ${String(existingBatch.imported_by)} at ${String(existingBatch.imported_at)}`,
    );
    console.info("    no new batch row will be written");
  } else {
    console.info(
      `  consent wording   ${statement.length} chars (${statementSource})`,
    );
    console.info(`  imported by       ${importedBy}`);
  }
  // Printed loudly because the difference between the test and live project is one env
  // var, and this script writes customer records.
  console.info(`  TARGET            ${new URL(url).host}`);
  console.info(
    `  mode              ${dryRun ? "DRY RUN (no writes)" : "LIVE WRITE"}`,
  );
  console.info("");

  if (!dryRun && args.yes !== true) {
    fail(
      "Refusing to write without --yes. Re-run with --yes once the TARGET above is " +
        "the project you meant, or set DRY_RUN=1 to preview.",
    );
  }

  // ---- work out what needs doing -----------------------------------------------------
  const emails = leads.map((l) => l.email);
  const refs = leads.map((l) => l.consentEvidenceRef);

  const { data: existingRows, error: readError } = await supabase
    .from("leads")
    .select("id, email, consent_evidence_ref, campaign")
    .or(
      `consent_evidence_ref.in.(${refs.map((r) => `"${r}"`).join(",")}),` +
        `email.in.(${emails.map((e) => `"${e}"`).join(",")})`,
    );
  if (readError) fail(`Could not read existing leads: ${readError.message}`);

  const byEvidenceRef = new Set<string>();
  const idByEmail = new Map<string, string>();
  for (const row of existingRows ?? []) {
    const ref = row.consent_evidence_ref as string | null;
    if (ref) byEvidenceRef.add(ref);
    // Only adopt rows that belong to this cohort and have no evidence id yet. Matching on
    // email alone across cohorts could hijack an unrelated lead who used the same address.
    // Scoped on `campaign`, not `source`: source now holds the channel (IMPORTED_SOURCE),
    // which is shared by EVERY Meta cohort and so would let one cohort's export adopt
    // another's rows. campaign is the cohort-level discriminator, and it is on the row
    // rather than joined through import_batch_id precisely because adopt targets are rows
    // that have no batch yet.
    if (!ref && row.campaign === cohort) {
      idByEmail.set(String(row.email).toLowerCase(), String(row.id));
    }
  }

  const plans = planImport(leads, byEvidenceRef, idByEmail);
  const counts = {
    skip: plans.filter((p) => p.action === "skip").length,
    adopt: plans.filter((p) => p.action === "adopt").length,
    insert: plans.filter((p) => p.action === "insert").length,
  };
  console.info(
    `  plan: ${counts.insert} insert, ${counts.adopt} adopt, ${counts.skip} skip`,
  );

  // Backfill may only stamp existing rows — see assertAdoptOnly. Checked before the
  // "nothing to do" exit so a mismatched export still reports the problem.
  if (existingBatch) {
    try {
      assertAdoptOnly(plans);
    } catch (error) {
      if (error instanceof CohortImportError) fail(error.message);
      throw error;
    }
  }

  if (counts.insert === 0 && counts.adopt === 0) {
    console.info("\n✓ Nothing to do — this cohort is already imported.\n");
    return;
  }

  if (dryRun) {
    for (const plan of plans) {
      if (plan.action !== "skip") {
        console.info(`    ${plan.action}: ${plan.lead.consentEvidenceRef}`);
      }
    }
    console.info(
      existingBatch
        ? "\n✓ Dry run complete — nothing written (no new batch row in backfill mode).\n"
        : "\n✓ Dry run complete — nothing written.\n",
    );
    return;
  }

  // ---- write -------------------------------------------------------------------------
  // Backfill attaches to the batch that already exists; a normal import mints one. The
  // existing row is never touched — it is append-only, and its row_count already describes
  // the import it recorded.
  let batchId: string;
  if (existingBatch) {
    batchId = String(existingBatch.id);
    console.info(`  batch reused: ${batchId} (not modified)`);
  } else {
    const batch: BatchRow = {
      imported_by: importedBy,
      cohort,
      platform,
      form_id: identity.formId,
      form_name: identity.formName,
      campaign_id: identity.campaignId,
      campaign_name: identity.campaignName,
      consent_statement: statement,
      consent_statement_source: statementSource,
      privacy_notice_url: privacyNoticeUrl,
      export_filename: basename(csvPath),
      export_sha256: sha256,
      // What this batch actually accounts for, not the file's row count: the rows it
      // skips already belong to an earlier batch.
      row_count: counts.insert + counts.adopt,
      notes,
    };
    const { data: batchRow, error: batchError } = await supabase
      .from("lead_import_batches")
      .insert(batch)
      .select("id")
      .single();
    if (batchError)
      fail(`Could not record the import batch: ${batchError.message}`);
    batchId = String(batchRow.id);
    console.info(`  batch recorded: ${batchId}`);
  }

  let inserted = 0;
  let adopted = 0;
  for (const plan of plans) {
    if (plan.action === "skip") continue;
    const { lead } = plan;

    if (plan.action === "adopt") {
      // Provenance only. Contact details and consent_at are NOT overwritten: the existing
      // row may have been corrected by hand, and this import is not a source of truth for
      // anything except where the consent came from.
      const { error } = await supabase
        .from("leads")
        .update({
          consent_evidence_ref: lead.consentEvidenceRef,
          consent_method: "meta_lead_form",
          import_batch_id: batchId,
        })
        .eq("id", plan.id)
        .is("consent_evidence_ref", null);
      if (error) {
        fail(`Could not adopt lead ${plan.id}: ${error.message}`);
      }
      adopted++;
      continue;
    }

    const { error } = await supabase.from("leads").insert({
      product: lead.product,
      // The channel, not the campaign — see IMPORTED_SOURCE. The campaign name goes to
      // its own column below.
      source: IMPORTED_SOURCE,
      campaign: lead.campaign,
      name: lead.name,
      mobile: lead.mobile,
      email: lead.email,
      consent: true,
      consent_at: lead.consentAt,
      consent_method: "meta_lead_form",
      consent_evidence_ref: lead.consentEvidenceRef,
      import_batch_id: batchId,
      ref: lead.ref,
      cis_status: lead.cisStatus,
      income_band: lead.incomeBand,
      already_filed: lead.alreadyFiled,
      // `leads.tax_year` is NOT NULL (20260812120000) and an imported lead never saw
      // the calculator's year selector, so it never told us a year. The current year is
      // ASSUMED for it — the same assumption the migration's backfill made for the
      // historical cohort, kept in step with it deliberately so an import run before and
      // after that migration produce the same rows. Not a --tax-year flag: nobody
      // importing a cohort knows the answer per lead either, and an ops-supplied year
      // would look like the subbie's answer without being one. Read from config so it
      // rolls forward with TAX_YEAR rather than pinning 2025/26 here.
      tax_year: TAX_YEAR,
    });
    if (error) {
      fail(
        `Could not insert lead ${lead.consentEvidenceRef}: ${error.message}`,
      );
    }
    inserted++;
  }

  console.info(
    `\n✓ ${inserted} inserted, ${adopted} adopted, ${counts.skip} skipped.\n`,
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
