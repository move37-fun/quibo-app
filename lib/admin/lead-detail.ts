/**
 * Lead-detail aggregator (server-only): joins a lead to everything hanging off it
 * — CIS documents, bank-statement batches, payments, declarations, analytics
 * events, and WhatsApp/SMS messages — all via the service-role client.
 *
 */

import "server-only";
import { listProfiles } from "@/lib/admin/admins";
import { SYSTEM_ACTOR_EMAIL } from "@/lib/admin/audit";
import {
  type BankBatchParse,
  toBankParseFiles,
} from "@/lib/admin/bank-parse-view";
import {
  type CisDocumentParse,
  loadCisDocumentParse,
} from "@/lib/admin/cis-parse-view";
import { fetchById, fetchWhere, getAdminSupabase } from "@/lib/admin/data";
import { profileNameMap } from "@/lib/admin/display-name";
import { listCisFiles, type StoredFile } from "@/lib/admin/files";
import { type LeadNote, listLeadNotes } from "@/lib/admin/lead-workflow";
import { normalizeE164 } from "@/lib/admin/phone";
import {
  assessBatchForGrouping,
  summarizeParsedFiles,
} from "@/lib/bank-statements/parsed-status";
import { getParsedStatementsForBatch } from "@/lib/bank-statements/parsed-store";
import { summarizeProposals } from "@/lib/bank-statements/proposal-status";
import { getProposalsForBatch } from "@/lib/bank-statements/proposal-store";
import { loadCaseArtefacts } from "@/lib/case-status/store";
import type { JourneyArtifacts } from "@/lib/journey/stations";
import {
  type QuestionSubmission,
  readSubmissions,
} from "@/lib/question-submissions/store";
import { getAllMessages } from "@/lib/whatsapp/conversations";
import {
  contactOf,
  isWindowOpen,
  threadFor,
  type WaMessage,
} from "@/lib/whatsapp/thread";

export interface CisDocSummary {
  id: string;
  uploadToken: string;
  tokenExpiresAt: string | null;
  identityClaimed: boolean;
  /** Receipt date shared by every CIS upload door. */
  statementsReceivedAt: string | null;
  consentAt: string | null;
  createdAt: string | null;
  files: StoredFile[];
  /**
   * The stored parse view, loaded even when transport is off. Read-only status
   * remains visible; the UI independently gates transmission controls.
   *
   * `files` and `parse.files` both resolve canonical document IDs under the same
   * upload link, so their indices point at the same private objects.
   */
  parse: CisDocumentParse | null;
}

export interface BankFile {
  documentId?: string;
  processingHold?: { id: string; reason: string; detectedAt: string };
  uploadedAt?: string;
  period?: string;
  name?: string;
  type?: string;
  size?: number;
  sourceType?: "bank" | "credit_card";
  path?: string;
}

/** One admin action concerning this lead, with the actor resolved to a label. */
export interface LeadAuditEntry {
  id: string;
  action: string;
  outcome: string;
  createdAt: string | null;
  /** Actor display name, falling back to the denormalised email, else null. */
  actorName: string | null;
  /** Derived from the stored actor identity, never a profile display name. */
  isAutomation: boolean;
  /** Safe action metadata; the activity view exposes only explicitly approved fields. */
  metadata: Record<string, unknown>;
}

export interface LeadDetail {
  lead: Record<string, unknown>;
  cisDocuments: CisDocSummary[];
  bankStatements: Record<string, unknown>[];
  /** Per-file parse state for each bank-statement batch, index-aligned with its files. */
  bankParse: BankBatchParse[];
  payments: Record<string, unknown>[];
  declarations: Record<string, unknown>[];
  events: Record<string, unknown>[];
  submissions: readonly QuestionSubmission[];
  messages: Record<string, unknown>[];
  /** Append-only notes timeline, newest first. */
  notes: LeadNote[];
  /** Admin actions on this lead (file opens, sends, owner changes), newest first. */
  auditTrail: LeadAuditEntry[];
  /** WhatsApp reply target (customer number on the latest message) + 24h window. */
  waContact: string | null;
  waWindowOpen: boolean;
  /**
   * Cohort-level consent provenance, when this lead was imported rather than captured
   * through the calculator. Null for web captures — their provenance is the lead row
   * itself (consent_method, consent_at, consent_statement_version).
   */
  importBatch: Record<string, unknown> | null;
  /**
   * Journey counts for the progress card. `null` when the read failed, which the
   * card must render as unknown rather than as "nothing done".
   */
  artifacts: JourneyArtifacts | null;
}

/**
 * Compute one batch's parse-state summary, degrading to the read-failure shape if
 * summarisation throws.
 *
 * WHY the try/catch: `summarizeParsedFiles` (via `reconcileBankStatement`) does
 * unguarded property access assuming the stored `parsed_statements.parsed` jsonb is
 * exactly `ParsedBankStatement` — there is no runtime validation of what comes back
 * out of that column. That was already true where this call originally lived (the
 * batch-chain API route), but there the blast radius is one request: a throw just
 * 500s that call. `getLeadDetail` is a Server Component's data loader, so an
 * unguarded throw here takes down the ENTIRE admin lead page — audit trail,
 * WhatsApp thread, workflow card, everything — over one malformed or legacy row.
 * Degrading to `readFailed: true` mirrors the `rows === null` branch below and
 * correctly withholds the Parse button: a batch whose state can't be determined
 * must not offer a control that could re-transmit.
 *
 * Extracted from `getLeadDetail` so this guard is unit-testable without mocking the
 * whole aggregation (Supabase reads, profiles, WhatsApp thread, ...).
 *
 * Also computes `alreadyCategorized`, via the SAME `summarizeProposals` the
 * categorise route's own re-send guard uses (lib/bank-statements/proposal-status.ts
 * names this function — the admin lead detail — as one of its three intended
 * callers). `attempted` is derived purely from the row count, so the `groups` arg
 * doesn't affect it here and an empty array is deliberately passed rather than
 * re-deriving `groupCandidates` from the reconciled chains just for this boolean —
 * that would cost a second read/computation for a value the function already gives
 * for free. A `getProposalsForBatch` read failure degrades to `false` (unknown, not
 * "definitely not attempted"): the CategorizeButton is one caller among several
 * (curl, another tab), so an over-eager confirm is a false negative here, never a
 * suppressed refusal — the route's own guard still fires either way.
 *
 * Also computes `chain` from the SAME `assessBatchForGrouping` the categorise
 * route and `loadCaseProposals` use, so all three agree about whether a batch's
 * spend lines may be grouped at all. Only the LABEL crosses to the client —
 * the verdict's `chains` carry the whole transcription for every family present
 * (see bank-parse-view.ts's privacy note). Both read-failure branches report
 * `"unknown"`: a batch whose state cannot be determined must not offer a
 * control that could transmit.
 *
 * `isNewest` is passed in rather than derived: only the caller knows this batch's
 * position in the lead's newest-first list, and re-reading `listBatchIdsForLead`
 * here would cost a query per batch to learn something the caller already has.
 */
export async function summarizeBatchParse(
  batchId: string,
  files: BankFile[],
  isNewest: boolean,
): Promise<BankBatchParse> {
  const [rows, proposalRows] = await Promise.all([
    getParsedStatementsForBatch(batchId),
    getProposalsForBatch(batchId),
  ]);
  const alreadyCategorized =
    proposalRows !== null && summarizeProposals([], proposalRows).attempted;
  if (rows === null) {
    return {
      batchId,
      files: [],
      readFailed: true,
      alreadyCategorized,
      ...(proposalRows === null ? { proposalReadFailed: true } : {}),
      chain: "unknown",
      isNewest,
    };
  }
  try {
    const statuses = summarizeParsedFiles(
      files.map((f) => f.path ?? null),
      rows,
    );
    const verdict = assessBatchForGrouping(statuses);
    return {
      batchId,
      files: toBankParseFiles(files, statuses),
      readFailed: false,
      alreadyCategorized,
      ...(proposalRows === null ? { proposalReadFailed: true } : {}),
      // `incomplete` maps to "broken" only in the sense that the button stays
      // disabled; the files check above it in categorizeDisabledReason reports that
      // case in its own words, so this label is never the one shown for it.
      //
      // `ready` splits into "held" and "partial": `verdict.blocked` names every
      // family that could not be used alongside the usable ones (Task 2/3 of the
      // partial-categorisation plan taught `assessBatchForGrouping` to return
      // `ready` even when only some families chain), so a batch with one good
      // family and one blocked one carries a DIFFERENT label IN THE DATA than a
      // batch where nothing is blocked at all — see the comment on
      // `BankBatchParse.chain`. ⚠️ That distinction governs `categorizeDisabledReason`
      // only (both labels return `null`, opening the button the same way); no admin
      // screen prints either label today, so this is not yet something an operator
      // can see.
      chain:
        verdict.kind === "ready"
          ? verdict.blocked.length > 0
            ? "partial"
            : "held"
          : verdict.kind === "incomplete"
            ? "broken"
            : verdict.reason,
      isNewest,
    };
  } catch (err) {
    // Message only — never the caught value, which may carry a transcribed row
    // (see lib/bank-statements/parsed-store.ts's logging convention).
    console.error(
      "[admin] bank-parse summarisation failed for batch",
      err instanceof Error ? err.message : String(err),
    );
    return {
      batchId,
      files: [],
      readFailed: true,
      alreadyCategorized,
      ...(proposalRows === null ? { proposalReadFailed: true } : {}),
      chain: "unknown",
      isNewest,
    };
  }
}

/**
 * Why CategorizeButton should be disabled for one batch, and the human-readable
 * reason to show — or `null` when the route will actually accept the request.
 *
 * Models every ALWAYS-REFUSE path the categorise route checks before it needs
 * anything this function doesn't already have (see the route's own step
 * ordering): batch not found in this page's view, the batch has been superseded
 * by a newer upload (409 `batch_superseded`), the lead has no tax year (409
 * `lead_missing_tax_year`), the parse state couldn't be read, not every file has
 * reconciled (409 `batch_incomplete`), and the batch doesn't chain — either
 * because a lone statement's period dates could not be read (409
 * `batch_period_unreadable`) or because the run genuinely has a hole, an overlap
 * or a balance break (409 `batch_unchained`). Order matches the route's own —
 * superseded, then tax year, then the reconciled-files check, then the chain — so
 * when several conditions fail, the reason shown is the one the route would
 * actually hit first.
 *
 * DELIBERATELY NOT MODELLED: the route's 409 `no_money_out` (empty
 * `groupCandidates` result). Whether a fully-reconciled batch's spend lines
 * group to zero depends on the actual transaction data, which this function —
 * fed only server-rendered summary props, no DB call — does not have. Giving it
 * that data just to light up a button would mean shipping line-item detail to
 * the client for no other reason, which is a worse trade than leaving this one
 * case to the route: `CategorizeButton`'s `messageFor` already renders
 * `no_money_out` as a clear, count-free message rather than a broken-looking
 * failure, so nothing here needs to pre-empt it.
 *
 * Extracted (beside `summarizeBatchParse`) so each condition is independently
 * testable without rendering the page.
 */
export function categorizeDisabledReason(
  parse: BankBatchParse | undefined,
  taxYear: string | null | undefined,
): string | null {
  if (!parse) {
    return "This batch's state hasn't loaded. Retry.";
  }
  // ⚠️ `isNewest` DELIBERATELY DOES NOT DISABLE THIS BUTTON any more (16 Sep 2026).
  // It is still true, and still worth showing an operator, but since
  // `loadCaseProposals` began merging every batch a lead sent, an older batch's
  // proposals ARE read — so categorising one is necessary work rather than a
  // pointless disclosure. Re-adding a gate here would strand the first account of
  // every multi-account submit exactly as the pipeline's own removed check did:
  // see WHY A SUPERSEDED BATCH IS NO LONGER REFUSED in lib/bank-statements/pipeline.ts.
  if (!taxYear) {
    return "This lead has no tax year on file, so it cannot be categorised yet.";
  }
  if (parse.readFailed) {
    return "Couldn't check this batch's reconciled state. Retry.";
  }
  if (
    parse.files.length === 0 ||
    parse.files.some(
      (f) =>
        f.status !== "reconciled" && f.status !== "running_balances_verified",
    )
  ) {
    return "Every file in this batch must be reconciled first.";
  }
  if (parse.chain === "period_unreadable") {
    // A batch of one whose period line could not be read. Says so plainly rather
    // than sending an operator to hunt the missing month the message below
    // describes — with a single statement there is no pair to join, so that
    // wording was never true here.
    return "Couldn't read this statement's period dates. Re-parse the file.";
  }
  if (parse.chain !== "held" && parse.chain !== "partial") {
    // Every file reconciled and the batch still doesn't join up — a missing
    // month, an overlap, or a balance break. Names no file, date or balance:
    // the batch-chain route is where an operator reads which pair is at fault.
    // `partial` reaches this button just as `held` does: at least one family
    // chains, and Tasks 2/3 made that enough to categorise on — the two labels
    // differ only in whether every family did, not in whether the button opens.
    return "These statements don't join up. Check the batch chain first.";
  }
  return null;
}

export async function getLeadDetail(id: string): Promise<LeadDetail | null> {
  const lead = await fetchById("leads", id, "*");
  if (!lead) return null;

  const svc = getAdminSupabase();

  // CIS docs: pull the bytea only to derive presence booleans (see file header).
  const { data: cisRaw } = await svc
    .from("upload_links")
    .select(
      "id, upload_token, token_expires_at, identity_claimed, statements_received_at, consent_at, created_at",
    )
    .eq("lead_id", id)
    .order("created_at", { ascending: false });

  const cisDocuments: CisDocSummary[] = await Promise.all(
    ((cisRaw ?? []) as Record<string, unknown>[]).map(async (d) => ({
      id: String(d.id),
      uploadToken: String(d.upload_token),
      tokenExpiresAt: (d.token_expires_at as string) ?? null,
      identityClaimed: Boolean(d.identity_claimed),
      statementsReceivedAt: (d.statements_received_at as string) ?? null,
      consentAt: (d.consent_at as string) ?? null,
      createdAt: (d.created_at as string) ?? null,
      files: await listCisFiles(id, String(d.upload_token)),
      parse: await loadCisDocumentParse(String(d.id)),
    })),
  );

  const [
    bankRows,
    payments,
    declarations,
    events,
    submissions,
    messages,
    notes,
    auditRows,
    profiles,
    artifacts,
  ] = await Promise.all([
    fetchWhere("document_batches", "lead_id", id, {
      orderBy: "uploaded_at",
      select:
        "id,lead_id,intake_kind,account_label,uploaded_at,superseded_at,documents(id,name,mime_type,size_bytes,storage_path,document_type,file_index,uploaded_at,removed_at)",
    }),
    fetchWhere("payments", "lead_id", id),
    fetchWhere("return_declarations", "lead_id", id),
    fetchWhere("events", "lead_id", id),
    readSubmissions(svc, id),
    fetchWhere("whatsapp_messages", "lead_id", id, {
      orderBy: "sent_at",
      ascending: true,
    }),
    listLeadNotes(id),
    fetchWhere("admin_audit_log", "lead_id", id, {
      select:
        "id, created_at, actor_id, actor_email, action, outcome, metadata",
    }),
    listProfiles(),
    loadCaseArtefacts(id),
  ]);

  // Parse state per batch. One read per batch rather than a single lead-wide query: it
  // reuses getParsedStatementsForBatch's null-vs-empty contract, which is what lets a
  // read FAILURE stay distinguishable from "nothing parsed yet". A lead has one or two
  // batches in practice, so the extra round trips are not worth losing that distinction.
  //
  // `index === 0` IS "newest": fetchWhere defaults to `ascending: false`, so this list is
  // newest-first by `uploaded_at` — the same ordering `listBatchIdsForLead` uses, which is
  // what the route's own `batch_superseded` check compares against. Flip either ordering
  // and the button would be offered on the superseded batch and withheld on the current
  // one, so the two must stay in step.
  if (submissions === null) {
    throw new Error("Question submission history is unavailable.");
  }
  const bankStatements: Record<string, unknown>[] = bankRows
    .filter((row) => row.intake_kind === "statement" && !row.superseded_at)
    .map((row) => ({
      ...row,
      files: (
        (Array.isArray(row.documents) ? row.documents : []) as Record<
          string,
          unknown
        >[]
      )
        .filter((file) => !file.removed_at)
        .sort((a, b) => Number(a.file_index ?? 0) - Number(b.file_index ?? 0))
        .map((file) => ({
          documentId: file.id,
          name: file.name,
          type: file.mime_type,
          size: file.size_bytes,
          path: file.storage_path,
          sourceType: file.document_type,
          uploadedAt: file.uploaded_at,
        })),
    }));
  const bankParse: BankBatchParse[] = await Promise.all(
    bankStatements.map((b, index) =>
      summarizeBatchParse(
        String(b.id),
        (Array.isArray(b.files) ? b.files : []) as BankFile[],
        index === 0,
      ),
    ),
  );

  // Prefer the live profile label (matching how owners and note authors render), then the
  // email denormalised on the row — which is what keeps the trail readable once a profile
  // is gone. Two queries rather than a PostgREST embed, per the convention in
  // lib/admin/lead-workflow.ts.
  const actorNames = profileNameMap(profiles);
  const auditTrail = auditRows.map((r) => {
    const actorId = (r.actor_id as string) ?? null;
    return {
      id: String(r.id),
      action: String(r.action ?? ""),
      outcome: String(r.outcome ?? ""),
      createdAt: (r.created_at as string) ?? null,
      isAutomation: !actorId && r.actor_email === SYSTEM_ACTOR_EMAIL,
      actorName:
        (actorId ? actorNames[actorId] : null) ??
        ((r.actor_email as string) || null),
      metadata:
        r.metadata &&
        typeof r.metadata === "object" &&
        !Array.isArray(r.metadata)
          ? (r.metadata as Record<string, unknown>)
          : {},
    };
  });

  // WhatsApp reply target + window, derived here (not in the page render).
  //
  // ⚠️ SCOPED TO THE CONTACT'S NUMBER, NOT TO `lead_id` — and that is the whole point.
  // POST /api/admin/whatsapp/send authorises a free-form reply against
  // `threadFor(await getAllMessages(), contact)`, so a lead-scoped window here made the
  // page REFUSE sends the API would have accepted. Observed on staging (2 Sep 2026):
  // five `leads` rows share +447789975258, the inbound webhook matches by phone and
  // takes the FIRST row it finds, so a reply landed on a July row while the lead being
  // viewed held one outbound and no inbound — "outside the 24h window", wrongly, with
  // no way to tell from the screen. Calling the SAME function the route calls is what
  // makes the two structurally unable to disagree; keeping a second notion of "the
  // thread" is what produced the bug.
  //
  // No new exposure: /admin/whatsapp already renders every message grouped by contact,
  // so an admin can reach this exact thread one click away. It does mean a number
  // genuinely shared by two people would show both their messages — the real fix for
  // that is lead deduplication (the webhook's arbitrary first-match), which is tracked
  // separately and must not be papered over by re-narrowing this read.
  const contact = normalizeE164(
    typeof lead.mobile === "string" ? lead.mobile : null,
  );
  const wa = contact
    ? threadFor(await getAllMessages(), contact)
    : // No usable number on the lead row: fall back to the lead-scoped history, which is
      // all we have. `contactOf` on the newest message still gives a reply target for a
      // thread that predates a corrected/blank mobile.
      (messages as unknown as WaMessage[]);
  const waContact =
    // The lead's OWN number, when we have one — not the last message's. Derived from
    // history alone, `waContact` was null for a lead nobody had messaged yet, and
    // `canReply` is gated on it, so the composer was dead on exactly the leads campaign
    // 3 creates: brand-new ones with no conversation to reply to.
    contact ?? (wa.length ? contactOf(wa[wa.length - 1]) : null);
  const waWindowOpen = isWindowOpen(wa, Date.now());

  // Consent provenance for an imported lead. Fetched only when the lead points at a
  // batch, so web captures cost no extra query.
  const batchId = (lead.import_batch_id as string) ?? null;
  const importBatch =
    batchId && !lead.consent_provenance
      ? await fetchById("lead_import_batches", batchId)
      : null;

  return {
    importBatch,
    lead,
    cisDocuments,
    bankStatements,
    bankParse,
    payments,
    declarations,
    events,
    submissions,
    messages,
    notes,
    auditTrail,
    waContact,
    waWindowOpen,
    artifacts,
  };
}
