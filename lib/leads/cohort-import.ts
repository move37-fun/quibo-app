/**
 * Mapping a Meta lead-ads export into lead rows — pure and dependency-free so it can be
 * unit-tested without a database or a file. scripts/import-lead-cohort.mjs is the thin
 * I/O shell around this (same split as lib/whatsapp/thread.ts and its backfill script).
 *
 * The input is the CSV the Meta → Google Sheets connector produces, whose header is:
 *
 *   id, created_time, ad_id, ad_name, adset_id, adset_name, campaign_id, campaign_name,
 *   form_id, form_name, is_organic, platform, <three question columns>, email,
 *   full_name, phone_number, …ops workflow columns…
 *
 * Two things about that format matter and are handled here:
 *
 * 1. **Type tags.** The connector prefixes identifiers with a single-letter tag:
 *    `l:` on the lead id, `f:` on the form id, `c:` on the campaign id, `p:` on the
 *    phone number. Identifiers are stored VERBATIM (tag included) because the export is
 *    the evidence and stripping is a lossy reinterpretation — but the phone tag *is*
 *    stripped, because `leads.mobile` must stay a bare E.164 string for the WhatsApp
 *    matching in lib/admin/phone.ts to work.
 * 2. **Mixed UTC offsets.** `created_time` is local-to-the-viewer, so one file carries
 *    both `+02:00` and `-05:00`. Everything is normalised to UTC before it becomes
 *    `consent_at` — this reproduces exactly what the existing First-20 rows hold.
 *
 * Field conventions below match the rows already in production, deliberately: an import
 * must not invent a second shape for the same cohort.
 */

/** Column names in the connector's export. */
const COL = {
  id: "id",
  createdTime: "created_time",
  campaignId: "campaign_id",
  campaignName: "campaign_name",
  formId: "form_id",
  formName: "form_name",
  platform: "platform",
  email: "email",
  fullName: "full_name",
  phone: "phone_number",
  cisStatus: "did_you_work_under_cis_last_tax_year?",
  incomeBand: "roughly_what_did_you_earn_under_cis?",
  alreadyFiled: "have_you_already_filed_that_year's_return?",
} as const;

/** A raw export row, as parsed from CSV (every value a string). */
export type ExportRow = Record<string, string>;

/** The cohort-level facts shared by every row in one export. */
export interface CohortIdentity {
  formId: string;
  formName: string;
  campaignId: string;
  campaignName: string;
}

/** One lead, ready to be written by the import script. */
export interface MappedLead {
  /** Meta's leadgen id, verbatim from the export — the idempotency key. */
  consentEvidenceRef: string;
  /** Form-submission moment, normalised to UTC. */
  consentAt: string;
  name: string;
  email: string;
  mobile: string;
  /**
   * The campaign name, written to `leads.campaign` — NOT to `leads.source`. Imports used
   * to put this in `source`, which is documented as the originating calculator slug; the
   * two meanings collided and neither could be trusted. `source` now records the journey
   * (`IMPORTED_SOURCE` for these rows, since the subbie never saw a calculator) and the
   * campaign lives in its own column. See the 20260730130000 migration header.
   */
  campaign: string;
  /**
   * 'other': these leads never picked a trade, so there is no trade id to record. Same
   * value the existing First-20 rows carry.
   */
  product: string;
  /** 'fb' | 'ig' — the placement, mirroring what `?ref=` does for web captures. */
  ref: string;
  /** Follow-up metadata, passed through verbatim. Never used in the estimate. */
  cisStatus: string | null;
  incomeBand: string | null;
  alreadyFiled: string | null;
}

/** Product value for imported cohorts — they never chose a trade. */
export const IMPORTED_PRODUCT = "other";

/**
 * `leads.source` value for imported cohorts — the CHANNEL, not the campaign.
 *
 * These leads never saw a calculator, so there is no slug to record, but the channel is a
 * true answer to "where did this come from" and it keeps `source` NOT NULL. Spelled to
 * match `lead_import_batches.platform` rather than inventing a second name for one
 * channel. The campaign name goes to `leads.campaign` — keeping the two apart is the
 * whole point of the 20260730130000 migration.
 */
export const IMPORTED_SOURCE = "meta_lead_ads";

/** Raised for any malformed export. The script turns this into a non-zero exit. */
export class CohortImportError extends Error {}

/** Trim, and turn an empty string into null (the connector leaves blanks, not nulls). */
function orNull(value: string | undefined): string | null {
  const trimmed = (value ?? "").trim();
  return trimmed.length > 0 ? trimmed : null;
}

function required(row: ExportRow, column: string, rowNumber: number): string {
  const value = orNull(row[column]);
  if (value === null) {
    throw new CohortImportError(
      `row ${rowNumber}: missing required column "${column}"`,
    );
  }
  return value;
}

/**
 * Strip the connector's `p:` tag from a phone number. Unlike the identifiers, this one
 * must go: the value has to be comparable with `leads.mobile` and parseable as E.164.
 */
export function stripPhoneTag(raw: string): string {
  const trimmed = raw.trim();
  return trimmed.startsWith("p:") ? trimmed.slice(2).trim() : trimmed;
}

/**
 * Normalise the export's offset-bearing timestamp to a UTC ISO-8601 string. One file
 * legitimately mixes offsets, so this is not cosmetic — without it, `consent_at` would
 * be wrong by hours for some rows.
 */
export function toUtcIso(raw: string, rowNumber = 0): string {
  const ms = Date.parse(raw.trim());
  if (Number.isNaN(ms)) {
    throw new CohortImportError(
      `row ${rowNumber}: unparseable created_time "${raw}"`,
    );
  }
  return new Date(ms).toISOString();
}

/**
 * Read the cohort identity off the rows, requiring every row to agree.
 *
 * A mixed file is rejected rather than split: one batch row describes one form and one
 * consent wording, so two forms in one import would attach the wrong provenance to half
 * the leads. Import them as two cohorts instead.
 */
export function cohortIdentityOf(rows: readonly ExportRow[]): CohortIdentity {
  if (rows.length === 0) {
    throw new CohortImportError("export contains no data rows");
  }

  const identity: CohortIdentity = {
    formId: required(rows[0], COL.formId, 1),
    formName: required(rows[0], COL.formName, 1),
    campaignId: required(rows[0], COL.campaignId, 1),
    campaignName: required(rows[0], COL.campaignName, 1),
  };

  const fields: [keyof CohortIdentity, string][] = [
    ["formId", COL.formId],
    ["formName", COL.formName],
    ["campaignId", COL.campaignId],
    ["campaignName", COL.campaignName],
  ];

  rows.forEach((row, index) => {
    for (const [key, column] of fields) {
      const value = required(row, column, index + 1);
      if (value !== identity[key]) {
        throw new CohortImportError(
          `mixed cohort: ${column} is "${identity[key]}" on row 1 but "${value}" on ` +
            `row ${index + 1}. Split the export and import each cohort separately.`,
        );
      }
    }
  });

  return identity;
}

/** Map one export row to a lead. */
export function mapExportRow(row: ExportRow, rowNumber = 1): MappedLead {
  return {
    consentEvidenceRef: required(row, COL.id, rowNumber),
    consentAt: toUtcIso(required(row, COL.createdTime, rowNumber), rowNumber),
    name: required(row, COL.fullName, rowNumber),
    email: required(row, COL.email, rowNumber).toLowerCase(),
    mobile: stripPhoneTag(required(row, COL.phone, rowNumber)),
    campaign: required(row, COL.campaignName, rowNumber),
    product: IMPORTED_PRODUCT,
    ref: required(row, COL.platform, rowNumber),
    cisStatus: orNull(row[COL.cisStatus]),
    incomeBand: orNull(row[COL.incomeBand]),
    alreadyFiled: orNull(row[COL.alreadyFiled]),
  };
}

export interface MappedExport {
  identity: CohortIdentity;
  leads: MappedLead[];
}

/**
 * Map a whole export: assert one cohort, map every row, and reject duplicate lead ids
 * within the file (the DB's partial unique index would reject them anyway, but failing
 * here names the offending row instead of surfacing a constraint violation).
 */
export function mapExport(rows: readonly ExportRow[]): MappedExport {
  const identity = cohortIdentityOf(rows);
  const leads = rows.map((row, index) => mapExportRow(row, index + 1));

  const seen = new Set<string>();
  for (const lead of leads) {
    if (seen.has(lead.consentEvidenceRef)) {
      throw new CohortImportError(
        `duplicate lead id "${lead.consentEvidenceRef}" in the export`,
      );
    }
    seen.add(lead.consentEvidenceRef);
  }

  return { identity, leads };
}

/** What an import will do to one lead. */
export type Plan =
  | { action: "skip"; lead: MappedLead }
  | { action: "adopt"; lead: MappedLead; id: string }
  | { action: "insert"; lead: MappedLead };

/**
 * Decide, for every mapped lead, whether it is already imported, an existing row awaiting
 * provenance, or new.
 *
 * Pure given the two lookups it is handed, so the script's dry run and its real run share
 * one decision path and cannot disagree about what is about to happen.
 *
 * - `skip`   — the platform's lead id is already on a row. Re-running an import is a no-op.
 * - `adopt`  — a row exists with no evidence id (it predates provenance, or predates this
 *              script). It gets stamped, not duplicated. The caller is responsible for
 *              only offering rows from the SAME cohort that have no evidence id yet:
 *              matching on email across cohorts could hijack an unrelated lead who
 *              happens to use the same address.
 * - `insert` — genuinely new.
 */
export function planImport(
  leads: readonly MappedLead[],
  byEvidenceRef: ReadonlySet<string>,
  idByEmail: ReadonlyMap<string, string>,
): Plan[] {
  return leads.map((lead) => {
    if (byEvidenceRef.has(lead.consentEvidenceRef)) {
      return { action: "skip", lead };
    }
    const existing = idByEmail.get(lead.email);
    if (existing !== undefined) {
      return { action: "adopt", lead, id: existing };
    }
    return { action: "insert", lead };
  });
}

/**
 * Guard for backfilling into an EXISTING batch (the script's `--batch-id` mode).
 *
 * Attaching leads to a batch that is already written may only ever stamp rows that are
 * already there. An insert would be a lead the batch does not account for — and
 * `lead_import_batches` is append-only, so its `row_count` cannot be corrected afterwards.
 * Rather than silently write a batch whose count is a lie, refuse and send the caller to a
 * normal import (which mints its own batch with the right count).
 */
export function assertAdoptOnly(plans: readonly Plan[]): void {
  const inserts = plans.filter((p) => p.action === "insert");
  if (inserts.length === 0) return;
  const sample = inserts
    .slice(0, 5)
    .map((p) => p.lead.consentEvidenceRef)
    .join(", ");
  throw new CohortImportError(
    `--batch-id can only stamp leads that already exist, but ${inserts.length} row(s) ` +
      `in this export are new (${sample}${inserts.length > 5 ? ", …" : ""}). ` +
      `The batch is append-only, so its row_count cannot be updated to include them. ` +
      `Run a normal import (without --batch-id) to record them under their own batch.`,
  );
}
