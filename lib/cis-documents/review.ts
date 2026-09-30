import "server-only";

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
      evidenceVersion: null,
      confirmed: false,
      claimMaterials: false,
    };
  const { data, error } = await svc
    .from("cis_documents")
    .select("id")
    .eq("lead_id", leadId)
    .or("submitted_at.not.is.null,statements_received_at.not.is.null");
  if (error)
    return {
      status: "unavailable",
      grossPence: 0,
      deductedPence: 0,
      materialsPence: 0,
      reconciledFiles: 0,
      failedFiles: 0,
      evidenceVersion: null,
      confirmed: false,
      claimMaterials: false,
    };
  if (!data?.length)
    return {
      status: "not_required",
      grossPence: 0,
      deductedPence: 0,
      materialsPence: 0,
      reconciledFiles: 0,
      failedFiles: 0,
      evidenceVersion: null,
      confirmed: false,
      claimMaterials: false,
    };

  let grossPence = 0;
  let deductedPence = 0;
  let materialsPence = 0;
  let reconciledFiles = 0;
  let failedFiles = 0;
  let waiting = false;
  let evidenceVersion: string | null = null;

  for (const row of data) {
    const target = await getCisParseTarget(String(row.id));
    const parsed = await getParsedCisStatementsForDocument(String(row.id));
    const activity = await readCisPipelineActivity(String(row.id));
    if (!target.ok || !parsed || !activity)
      return {
        status: "unavailable",
        grossPence: 0,
        deductedPence: 0,
        materialsPence: 0,
        reconciledFiles: 0,
        failedFiles: 0,
        evidenceVersion: null,
        claimMaterials: false,
        confirmed: false,
      };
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
      grossPence += row.parsed.grossPence ?? 0;
      deductedPence += row.parsed.deductedPence ?? 0;
      materialsPence += row.parsed.materialsPence ?? 0;
      reconciledFiles += 1;
    }
  }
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
        evidenceVersion: null,
        claimMaterials: false,
        confirmed: false,
      };
    confirmed = confirmation?.evidence_version === evidenceVersion;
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
    evidenceVersion,
    confirmed,
    claimMaterials,
  };
}
