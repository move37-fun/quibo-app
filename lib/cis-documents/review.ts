import "server-only";

import { getLeadStore } from "@/lib/leads/store";
import {
  dateInTaxYear,
  taxYearBounds,
} from "@/lib/statement-parse/tax-year-scope";
import { getServiceSupabase } from "@/lib/supabase/server";
import { getCisParseTarget } from "./parse-target";
import { getParsedCisStatementsForDocument } from "./parsed-store";
import { readCisPipelineActivity } from "./pipeline-lease";
import { summarizeCisFiles } from "./pipeline-status";

export type CisReviewDraft = {
  status: "not_required" | "waiting" | "ready" | "unavailable";
  grossPence: number;
  deductedPence: number;
  materialsPence: number;
  reconciledFiles: number;
  failedFiles: number;
  outOfYearFiles: number;
  reviewReason?: "period_unreadable";
  evidenceVersion: string | null;
  confirmed: boolean;
  /**
   * Whether the saved confirmation claimed the materials as an expense.
   *
   * ⛔ ONLY EVER TRUE ALONGSIDE `confirmed`, and that pairing is the point. A
   * claim belongs to the evidence it was made about: when new CIS statements
   * land, `evidenceVersion` moves, `confirmed` goes false, and this goes with
   * it. Carrying the old tick forward would re-assert "I personally paid
   * these materials" about figures the subbie has never seen.
   */
  claimMaterials: boolean;
};

/** A checked dated table can establish its tax year without a printed period end. */
function cisEvidenceInTaxYear(
  parsed: {
    periodEnd: string | null;
    paymentRows?: readonly { date: string }[];
  },
  taxYear: string,
): boolean | null {
  const rows = parsed.paymentRows ?? [];
  if (rows.length === 0) return dateInTaxYear(parsed.periodEnd ?? "", taxYear);
  const rowScopes = rows.map((row) => dateInTaxYear(row.date, taxYear));
  if (rowScopes.some((scope) => scope === null || scope !== rowScopes[0]))
    return null;
  if (parsed.periodEnd !== null) {
    const periodScope = dateInTaxYear(parsed.periodEnd, taxYear);
    if (periodScope !== rowScopes[0]) return null;
  }
  return rowScopes[0];
}

/** Rebuild the customer-reviewable draft from durable reconciled evidence only. */
export async function getCisReviewDraft(
  leadId: string,
): Promise<CisReviewDraft> {
  const svc = getServiceSupabase();
  if (!svc)
    return {
      status: "not_required",
      grossPence: 0,
      deductedPence: 0,
      materialsPence: 0,
      reconciledFiles: 0,
      failedFiles: 0,
      outOfYearFiles: 0,
      evidenceVersion: null,
      confirmed: false,
      claimMaterials: false,
    };
  const { data, error } = await svc
    .from("document_batches")
    .select("id, upload_link_id, removal_version")
    .eq("lead_id", leadId)
    .eq("intake_kind", "cis");
  if (error)
    return {
      status: "unavailable",
      grossPence: 0,
      deductedPence: 0,
      materialsPence: 0,
      reconciledFiles: 0,
      failedFiles: 0,
      outOfYearFiles: 0,
      evidenceVersion: null,
      confirmed: false,
      claimMaterials: false,
    };
  const batches = data ?? [];
  const linkIds = [
    ...new Set(
      batches
        .map((batch) => batch.upload_link_id)
        .filter((id): id is string => typeof id === "string"),
    ),
  ];
  if (!linkIds.length)
    return {
      status: "not_required",
      grossPence: 0,
      deductedPence: 0,
      materialsPence: 0,
      reconciledFiles: 0,
      failedFiles: 0,
      outOfYearFiles: 0,
      evidenceVersion: null,
      confirmed: false,
      claimMaterials: false,
    };

  const taxYear = await getLeadStore()
    .taxYearFor(leadId)
    .catch(() => null);
  if (!taxYear || !taxYearBounds(taxYear))
    return {
      status: "unavailable",
      grossPence: 0,
      deductedPence: 0,
      materialsPence: 0,
      reconciledFiles: 0,
      failedFiles: 0,
      outOfYearFiles: 0,
      evidenceVersion: null,
      confirmed: false,
      claimMaterials: false,
    };

  let grossPence = 0;
  let deductedPence = 0;
  let materialsPence = 0;
  let reconciledFiles = 0;
  let failedFiles = 0;
  let outOfYearFiles = 0;
  let unknownPeriod = false;
  let waiting = false;
  let evidenceVersion: string | null = null;
  let activeLinks = 0;

  for (const linkId of linkIds) {
    const target = await getCisParseTarget(linkId);
    const parsed = await getParsedCisStatementsForDocument(linkId);
    const activity = await readCisPipelineActivity(linkId);
    if (!target.ok || !parsed || !activity)
      return {
        status: "unavailable",
        grossPence: 0,
        deductedPence: 0,
        materialsPence: 0,
        reconciledFiles: 0,
        failedFiles: 0,
        outOfYearFiles: 0,
        evidenceVersion: null,
        claimMaterials: false,
        confirmed: false,
      };
    if (target.target.files.length === 0) continue;
    activeLinks += 1;
    const statuses = summarizeCisFiles(
      target.target.files.map((file) => ({ name: file.name, path: file.path })),
      parsed.map((item) => ({
        filePath: item.filePath,
        outcome: item.outcome,
        reconCode: item.reconCode,
        parsed: item.parsed,
        parsedAt: item.parsedAt,
      })),
      activity.liveClaim,
    );
    waiting ||= statuses.some(
      (file) => file.state === "waiting" || file.state === "reading",
    );
    failedFiles += statuses.filter((file) => file.state === "failed").length;
    for (const item of parsed) {
      if (!evidenceVersion || item.parsedAt > evidenceVersion)
        evidenceVersion = item.parsedAt;
    }
    for (const file of target.target.files) {
      const row = parsed.filter((item) => item.filePath === file.path).at(-1);
      if (row?.outcome !== "reconciled" || !row.parsed) continue;
      const status = statuses.find((item) => item.path === file.path);
      if (status?.state !== "reconciled") continue;
      const inYear = cisEvidenceInTaxYear(row.parsed, taxYear);
      if (inYear === null) {
        unknownPeriod = true;
        continue;
      }
      if (!inYear) {
        outOfYearFiles += 1;
        continue;
      }
      grossPence += row.parsed.grossPence ?? 0;
      deductedPence += row.parsed.deductedPence ?? 0;
      materialsPence += row.parsed.materialsPence ?? 0;
      reconciledFiles += 1;
    }
  }
  if (unknownPeriod)
    return {
      status: "unavailable",
      grossPence: 0,
      deductedPence: 0,
      materialsPence: 0,
      reconciledFiles: 0,
      failedFiles: 0,
      outOfYearFiles: 0,
      evidenceVersion: null,
      confirmed: false,
      claimMaterials: false,
      reviewReason: "period_unreadable",
    };
  if (activeLinks === 0)
    return {
      status: "not_required",
      grossPence: 0,
      deductedPence: 0,
      materialsPence: 0,
      reconciledFiles: 0,
      failedFiles: 0,
      outOfYearFiles: 0,
      evidenceVersion: null,
      confirmed: false,
      claimMaterials: false,
    };
  const removalVersions = batches
    .filter((row) => Number(row.removal_version) > 0)
    .map((row) => `${row.id}:${row.removal_version}`)
    .sort()
    .join(",");
  if (evidenceVersion && removalVersions)
    evidenceVersion = `${evidenceVersion}:removed:${removalVersions}`;
  if (evidenceVersion && outOfYearFiles > 0)
    evidenceVersion = `${evidenceVersion}:scope:${taxYear}:v2`;
  let confirmed = false;
  let claimMaterials = false;
  let confirmedFigures: {
    grossPence: number;
    deductedPence: number;
    materialsPence: number;
  } | null = null;
  if (!waiting && evidenceVersion) {
    const { data: confirmation, error: confirmationError } = await svc
      .from("cis_review_confirmations")
      .select(
        "evidence_version, claim_materials, gross_pence, deducted_pence, materials_pence",
      )
      .eq("lead_id", leadId)
      .order("confirmed_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (confirmationError)
      return {
        status: "unavailable",
        grossPence: 0,
        deductedPence: 0,
        materialsPence: 0,
        reconciledFiles: 0,
        failedFiles: 0,
        outOfYearFiles: 0,
        evidenceVersion: null,
        claimMaterials: false,
        confirmed: false,
      };
    // The confirmation column was originally timestamptz. Its existing values
    // become PostgreSQL-formatted text when migrated, while parsedAt arrives as
    // ISO text. Compare those unchanged timestamps by instant; a removal
    // version contains a suffix and must match exactly.
    const savedVersion = confirmation?.evidence_version;
    confirmed =
      savedVersion === evidenceVersion ||
      (typeof savedVersion === "string" &&
        !evidenceVersion.includes(":removed:") &&
        Number.isFinite(Date.parse(savedVersion)) &&
        Date.parse(savedVersion) === Date.parse(evidenceVersion));
    // ⛔ GATED ON `confirmed`, never read on its own. A stored tick against a
    // SUPERSEDED evidence version is a claim about figures the subbie has not
    // seen, and surfacing it would re-assert their declaration on their
    // behalf.
    claimMaterials = confirmed && confirmation?.claim_materials === true;
    if (confirmed && confirmation) {
      const figures = [
        confirmation.gross_pence,
        confirmation.deducted_pence,
        confirmation.materials_pence,
      ];
      if (
        !figures.every(
          (value) =>
            typeof value === "number" &&
            Number.isSafeInteger(value) &&
            value >= 0,
        ) ||
        confirmation.gross_pence <= 0 ||
        confirmation.deducted_pence > confirmation.gross_pence
      ) {
        return {
          status: "unavailable",
          grossPence: 0,
          deductedPence: 0,
          materialsPence: 0,
          reconciledFiles: 0,
          failedFiles: 0,
          outOfYearFiles: 0,
          evidenceVersion: null,
          confirmed: false,
          claimMaterials: false,
        };
      }
      confirmedFigures = {
        grossPence: confirmation.gross_pence,
        deductedPence: confirmation.deducted_pence,
        materialsPence: confirmation.materials_pence,
      };
    }
  }
  return {
    status: waiting ? "waiting" : "ready",
    grossPence: confirmedFigures?.grossPence ?? grossPence,
    deductedPence: confirmedFigures?.deductedPence ?? deductedPence,
    materialsPence: confirmedFigures?.materialsPence ?? materialsPence,
    reconciledFiles,
    failedFiles,
    outOfYearFiles,
    evidenceVersion,
    confirmed,
    claimMaterials,
  };
}
