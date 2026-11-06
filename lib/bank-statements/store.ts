import { requireAdPurchase } from "@/lib/billing/ad-access";
import type { UploadAccountSelection } from "./account-selection";
/**
 * Bank-statement upload persistence (the concierge "get real transaction data in" flow).
 *
 * A subbie uploads their bank statements (images / PDFs), one account/batch at a time,
 * immediately after the calculator → lead-capture step. Each submission is ONE batch
 * (one account + period) and becomes its own row — a lead can come back and add another
 * account later (repeatable, many rows per lead).
 *
 * ⚠️ "ONE AT A TIME" IS A FACT ABOUT THIS MODULE, NOT ABOUT THE FORM. Since 11 Sep 2026
 * the upload form stacks several accounts on one page and posts them SEQUENTIALLY, one
 * request each. That deliberately did not change the contract here: a batch still
 * carries a single accountLabel and period, which is the reason the accounts cannot be
 * merged into one request, along with MAX_STATEMENT_TOTAL_MB, which is sized for one
 * request rather than one sitting. Do not "optimise" the form into a single multi-account
 * POST without changing both. This is deliberately separate from the
 * CIS document flow (lib/cis-documents/store.ts): different payload (account/period, not
 * UTR/NI), different entry model (in-session self-serve, not an ops-minted link), and
 * different cardinality (repeatable, not single-use). It reuses the same primitives:
 * the service-role Supabase client, the "RLS on / no policies" posture, the shared file
 * validation, and a private bucket reached only via server-generated signed URLs.
 *
 * Use `getBankStatementStore()` (server-side) to get the right implementation. Files hold
 * financial data — this module must run server-side only and must NEVER log file contents.
 *
 * NOTE (security): there are THREE ownership proofs, and a batch must satisfy exactly one.
 *
 *  1. SESSION (`submitStatements`) — the unguessable `leadId` (UUIDv4, returned only to
 *     the capturing browser) plus the `qb_sid` session id, which must match the value
 *     stamped on the lead at capture. The session id alone is soft (a client cookie), so
 *     it is defence-in-depth on a write-only append path — the leadId is the real secret.
 *  2. TOKEN (`submitStatementsByToken`) — a server-minted, expiring upload token that
 *     resolves to the lead server-side. This is the stronger of the two: nothing
 *     lead-identifying crosses the wire at all.
 *
 * The second door was the one this header used to predict ("if stronger binding is needed
 * later, mint a server-side upload token like the CIS flow"), and it turned out to be
 * needed for reach, not strength: ~90% of real leads are cohort/Meta imports that never
 * ran the calculator, so they have no `session_id` and door 1 rejects them HERE, in the
 * store, not merely in the UI. It reuses the CIS flow's existing token rather than
 * minting a parallel one, so a subbie follows one link, not two.
 *
 *  3. VERIFIED CASE (`submitStatementsForVerifiedCase`) — a signed-in customer whose
 *     Supabase session email `findAdoptableCases` has matched to this lead. The
 *     STRONGEST of the three: a verified identity rather than a secret someone could
 *     forward, and the only one that survives the subbie losing their link.
 *
 *     It exists because doors 1 and 2 both leave a SIGNED-IN customer with nowhere to
 *     upload: door 1 needs the anonymous calculator session that a returning visitor no
 *     longer has, and door 2 needs a staff-minted link. Before this, no /dashboard page
 *     mounted the upload form at all, so the self-serve journey broke at its second step.
 *
 *     ⚠️ THIS DOOR'S CHECK IS NOT IN THIS MODULE. The store has no session to inspect, so
 *     `submitStatementsForVerifiedCase` TRUSTS ITS CALLER to have re-checked the lead id
 *     against `findAdoptableCases(profile.email)` — the session's own verified email,
 *     never anything read from the request body. Same trusted-caller contract as
 *     `findAdoptableCases` itself, whose module doc says in caps that it "trusts this
 *     call site completely to have already verified the address". The name says
 *     "verified" so a new call site reads as an assertion it has to earn. One caller
 *     today: app/api/dashboard/bank-statements/submit/route.ts.
 *
 * Adding a FOURTH door means adding an ownership proof, never relaxing one of these.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  MAX_BANK_STATEMENT_FILES,
  MAX_CARD_STATEMENT_FILES,
} from "@/config/uploads";
// The upload token lives on `upload_links`, so the CIS store owns what one means —
// this module asks it rather than re-implementing expiry against another module's table.
import {
  memoryCisDocumentStore,
  SupabaseCisDocumentStore,
} from "@/lib/cis-documents/store";
import {
  commitDocumentUpload,
  type VerifiedCustomerUpload,
} from "@/lib/documents/store";
import { getServiceSupabase } from "@/lib/supabase/server";
import type { UploadReceipt } from "@/lib/uploads/duplicate-types";
import {
  prepareUniqueFiles,
  removeRejectedFiles,
} from "@/lib/uploads/duplicates";
import {
  type StatementSourceType,
  sanitizeFilename,
  type UploadFile,
  validateCombinedTotalSize,
  validateStatementFiles,
} from "@/lib/uploads/files";
import { kickOffStatementPipeline } from "./pipeline-kickoff";

const BUCKET = "bank-statements";

/** How long a generated signed URL stays valid (seconds) — short-lived by design. */
const SIGNED_URL_TTL_SECONDS = 60 * 10; // 10 minutes

export interface SubmitStatementsInput {
  /** The lead this batch belongs to (from POST /api/leads). */
  leadId: string;
  /** Anonymous browser session id (qb_sid) — must match the lead's session_id. */
  sessionId: string;
  /** Free-text account label, e.g. "Barclays current account". Optional. */
  accountLabel?: string;
  /** Explicit consent to store the statements. Required. */
  consent: boolean;
  /** ISO-8601 timestamp of consent (server-stamped by the route, never the client). */
  consentAt: string;
  files: UploadFile[];
}

/**
 * The SECOND door into this store: a batch authorised by a tokenised upload link
 * rather than by an in-browser calculator session.
 *
 * Carries NO leadId. The token resolves to one server-side (see
 * CisDocumentStore.findLeadForUnexpiredToken), so the client is never told which
 * lead it is uploading against — strictly less than the session door hands out,
 * where the browser holds the leadId itself.
 *
 * This exists because ~90% of real leads are cohort/Meta imports that never ran the
 * calculator, so they have no `session_id` and the session door rejects them at the
 * store, not merely in the UI. Without this they could not supply statements at all,
 * which left the expense side of the engine with no intake for almost every customer.
 */
export interface SubmitStatementsByTokenInput extends UploadAccountSelection {
  /** Opaque upload token from the tokenised link. Proves ownership on its own. */
  token: string;
  /** Free-text account label, e.g. "Barclays current account". Optional. */
  accountLabel?: string;
  /** Explicit consent to store the statements. Required. */
  consent: boolean;
  /** ISO-8601 timestamp of consent (server-stamped by the route, never the client). */
  consentAt: string;
  files: UploadFile[];
}

/**
 * The VERIFIED-CASE door: a signed-in customer uploading against their own case.
 *
 * Carries a bare `leadId` and no secret, because the proof is the session itself —
 * see the caps warning in the module doc about who is responsible for checking it.
 */
export interface SubmitStatementsForCaseInput extends UploadAccountSelection {
  /**
   * The lead this batch belongs to.
   *
   * ⚠️ MUST already have been re-checked against `findAdoptableCases(profile.email)`
   * by the caller. Passing a client-supplied id straight through would let anyone
   * file statements against any case.
   */
  leadId: string;
  /** Free-text account label, e.g. "Barclays current account". Optional. */
  accountLabel?: string;
  /** Explicit consent to store the statements. Required. */
  consent: boolean;
  /** ISO-8601 timestamp of consent (server-stamped by the route, never the client). */
  consentAt: string;
  files: UploadFile[];
}

export interface SubmitStatementsResult extends UploadReceipt {
  ok: boolean;
  /** The upload (batch) id on success. */
  id?: string;
  error?: string;
}

export interface BatchRow {
  id: string;
  leadId: string | null;
  /**
   * When the batch arrived, ISO-8601 — server-stamped by the database, never read
   * from a client.
   *
   * Here for `resumeBatch` (lib/bank-statements/pipeline-resume.ts), which needs a
   * reference time for "how long has nothing happened" and has none when a batch has
   * no claim rows at all — the case where the kickoff dispatch failed outright and
   * no hop ever ran.
   */
  uploadedAt: string;
  /** Optional free-text account label already stored on the upload row. */
  accountLabel?: string | null;
  bankAccount?: { id: string; label: string } | null;
  cardAccount?: { id: string; label: string } | null;
  files: {
    id?: string;
    sha256?: string | null;
    name: string;
    type: string;
    size: number;
    path: string;
    /** See StatementSourceType. Rows written before this field existed have none. */
    sourceType?: StatementSourceType;
  }[];
}

/**
 * The outcome of reading one batch, with "there is no such batch" kept APART from
 * "the read failed".
 *
 * ⚠️ THIS DISTINCTION IS THE WHOLE POINT, and it was learned the expensive way.
 * `getBatch` collapses both into null, and `advancePipeline` rendered that null as
 * the ops alert `batch_missing` — so five staging batches reported a row that was
 * present and readable the entire time as MISSING, and the real failure (whatever
 * makes the read fail ~14 hops into a chain) stayed invisible for two days while
 * three different mechanisms were blamed for it.
 *
 * `error` carries the underlying message so a caller can put it somewhere durable.
 * A Worker log is not durable enough here: the failing invocations are exactly the
 * ones `wrangler tail` dropped when this was investigated live.
 */
export type BatchRead =
  | { kind: "found"; batch: BatchRow }
  | { kind: "absent" }
  | { kind: "unreadable"; error: string };

export interface BankStatementStore {
  /** Accept one batch of statements for a lead: validate, store files, record the batch. */
  submitStatements(
    input: SubmitStatementsInput,
  ): Promise<SubmitStatementsResult>;

  /**
   * Same, but authorised by a tokenised upload link instead of a calculator session.
   *
   * A SECOND ownership proof, not a weakening of the first: `submitStatements`
   * still demands the session match, and neither door can satisfy the other's
   * check. The token is the stronger of the two — server-minted, expiring, and
   * never held by the client as a lead id.
   *
   * Repeatable while the token lives, because the batch model is explicitly
   * many-per-lead (one account each). See SubmitStatementsByTokenInput.
   */
  submitStatementsByToken(
    input: SubmitStatementsByTokenInput,
  ): Promise<SubmitStatementsResult>;

  /**
   * Same again, authorised by a VERIFIED SIGNED-IN SESSION owning the case.
   *
   * The door a returning customer uses: no calculator session to remember, no
   * link to keep. Repeatable like the token door, because the batch model is
   * many-per-lead (one account each).
   *
   * ⚠️ TRUSTS ITS CALLER for the ownership check — see the module doc.
   */
  submitStatementsForVerifiedCase(
    input: SubmitStatementsForCaseInput,
  ): Promise<SubmitStatementsResult>;

  /**
   * Read one batch's metadata. Used by the parse route to learn which objects to
   * fetch, and by the live-questions join (lib/live-questions/case-proposals.ts)
   * to learn the batch's authoritative file list. Returns null when the batch
   * does not exist OR the read itself failed (Supabase unconfigured, a query
   * error, or an unexpected throw) — never throws, mirroring
   * listBatchIdsForLead/getParsedStatementsForBatch's contract. A caller that
   * needs to distinguish "no such batch" from "could not look" cannot do so
   * from this method alone — use `readBatch` for that, which this delegates to.
   */
  getBatch(uploadId: string): Promise<BatchRow | null>;

  /**
   * The same read as `getBatch`, with "no such batch" kept apart from "the read
   * failed". See `BatchRead`.
   *
   * ⚠️ THE PIPELINE MUST USE THIS ONE, not `getBatch`. `advancePipeline` and
   * `resumeBatch` decide whether to alert an operator and how to name the stop, and
   * a read failure reported as `batch_missing` sends whoever reads that alert
   * looking for a deleted row that is sitting there intact. Every other caller can
   * keep using `getBatch`: an admin page or a file-URL route has nothing different
   * to do about the two cases, and widening them all would be churn.
   *
   * Never throws, exactly like `getBatch`.
   */
  readBatch(uploadId: string): Promise<BatchRead>;

  /**
   * Short-lived signed URLs for a batch's files, index-aligned with `files` —
   * position i of the result is file i's URL, or null.
   *
   * A null slot means THAT file's URL could not be minted (object missing, storage
   * error) — it is never dropped from the array. Compacting it out (e.g. via
   * `.filter`) would shift every later file's URL down by one, so a caller
   * fetching by index would pair the WRONG file's bytes with the right file's path
   * — a misattributed disclosure that can't be recalled. Any future caller must
   * treat a null slot as "this file's URL is unavailable" and fail only that one
   * file — this warning binds it even though none exists yet (see below).
   *
   * Has NO production caller today: the parse route transmits one file per request
   * and uses the single-file `createSignedUrl` below instead (a dozen ten-minute
   * URLs to use one was the original waste this method left behind). Kept on the
   * interface for a future batch-wide caller — do not delete it — and keeps the
   * bucket private either way: signed URLs only, never a public bucket.
   */
  createSignedUrls(uploadId: string): Promise<(string | null)[]>;

  /**
   * Sign ONE file by its index in the batch's `files` array.
   *
   * The parse route transmits a single file per request, so the batch-wide variant minted
   * a dozen ten-minute URLs to use one — 144 of them across a 12-file batch. This takes an
   * INDEX rather than a path on purpose: re-reading and indexing keeps the "this URL
   * belongs to this batch" binding, which a path-taking variant would hand to the caller.
   *
   * Returns null when the batch is unreadable, the index is out of range, or that file
   * carries no path — the same "this one file is unavailable" signal a null slot carries
   * in createSignedUrls.
   */
  createSignedUrl(uploadId: string, index: number): Promise<string | null>;

  /**
   * List a lead's batch ids, NEWEST FIRST — a re-upload supersedes an earlier attempt,
   * so a consumer (e.g. the live-questions page) must see the current picture, not the
   * first one ever submitted.
   *
   * Returns `null` on a read failure, NEVER `[]` — the same distinction
   * `getParsedStatementsForBatch` documents. An empty array means "this lead has
   * uploaded nothing", which a caller renders differently from "we could not look";
   * collapsing a transient failure into that state would tell a lead with perfectly
   * good data that they never uploaded anything.
   */
  listBatchIdsForLead(leadId: string): Promise<string[] | null>;
}

/** Friendly, non-revealing message when the lead/session binding fails. */
const BINDING_ERROR =
  "We couldn't match this upload to your session. Please start again.";

/** Friendly, non-revealing message when an upload token is unknown, expired or unreadable. */
const INVALID_TOKEN_ERROR =
  "This link has expired. Ask Quibo for a fresh one and we'll sort it.";

/**
 * The payload rules ALL THREE doors share — what is being uploaded, as opposed to who is
 * allowed to. Kept separate from the ownership checks so adding a door can never
 * accidentally skip the consent or file limits: every entry point calls this.
 */
function validatePayload(input: {
  consent: boolean;
  files: UploadFile[];
}): string | null {
  if (!input.consent) return "Please tick the box to agree before uploading.";

  // Split by sourceType and validate EACH ONE against its own cap — never the combined
  // count against a single cap, which would let a 12-bank+12-card batch (24 files)
  // fail as "too many" against the 12-file bank limit even though neither sourceType
  // alone exceeds it. An untagged/missing sourceType defaults to "bank", matching
  // fileMetadata's default for the two doors that never set it.
  const bankFiles = input.files.filter(
    (f) => (f.sourceType ?? "bank") === "bank",
  );
  const cardFiles = input.files.filter((f) => f.sourceType === "credit_card");

  // Rich, 2026-09-04 ("also/instead"): a card statement is accepted with NO bank
  // statement at all, so neither sourceType is individually required — only that the
  // batch as a whole isn't empty. validateStatementFiles on an empty array returns
  // "at least one statement" on its own, which is what a single-zone form wanted;
  // here that check only fires once, for the whole batch.
  if (bankFiles.length === 0 && cardFiles.length === 0) {
    return "Please attach at least one statement.";
  }
  // Authoritative check — must use the bank cap (12), not the validator's CIS default (8),
  // or files 9–12 the route accepted would be silently rejected here.
  if (bankFiles.length > 0) {
    const bankError = validateStatementFiles(
      bankFiles,
      MAX_BANK_STATEMENT_FILES,
    );
    if (bankError) return bankError;
  }
  if (cardFiles.length > 0) {
    const cardError = validateStatementFiles(
      cardFiles,
      MAX_CARD_STATEMENT_FILES,
    );
    if (cardError) return cardError;
  }
  // The two calls above each sum only THEIR OWN family against MAX_STATEMENT_TOTAL_MB,
  // so a batch could pass both while its COMBINED bytes still exceed the ceiling that
  // bounds the request under the Cloudflare Workers body cap. Check the union, once,
  // in addition to (not instead of) the per-family calls above.
  const combinedError = validateCombinedTotalSize(input.files);
  if (combinedError) return combinedError;
  return null;
}

/** Server-side shape validation for the SESSION door (never trusts the client). */
function validateSubmission(input: SubmitStatementsInput): string | null {
  if (!input.leadId || input.leadId.trim().length === 0) return BINDING_ERROR;
  if (!input.sessionId || input.sessionId.trim().length === 0)
    return BINDING_ERROR;
  return validatePayload(input);
}

/** Server-side shape validation for the TOKEN door. */
function validateTokenSubmission(
  input: SubmitStatementsByTokenInput,
): string | null {
  if (!input.token || input.token.trim().length === 0)
    return INVALID_TOKEN_ERROR;
  return validatePayload(input);
}

/**
 * Server-side shape validation for the VERIFIED-CASE door.
 *
 * Checks only that a lead id is PRESENT — whether it is THIS customer's lead is the
 * caller's job and cannot be answered here, since the store holds no session. Reusing
 * BINDING_ERROR keeps the customer-facing wording identical to the session door's.
 */
function validateCaseSubmission(
  input: SubmitStatementsForCaseInput,
): string | null {
  if (!input.leadId || input.leadId.trim().length === 0) return BINDING_ERROR;
  return validatePayload(input);
}

/**
 * Metadata recorded per file (never the bytes) so the parse task knows what to
 * fetch. `sourceType` defaults to "bank" for callers that never set it — the DASHBOARD
 * door only, now that the token door threads it for both families as the session door
 * does (10 Sep 2026). `lib/bank-statements/pipeline.ts`'s
 * `runParseFile` reads this field to dispatch each file to its own family's transport
 * door, parser and reconciliation gate — the "later task" this comment used to point
 * to is done.
 */
function fileMetadata(file: UploadFile, path: string) {
  return {
    name: sanitizeFilename(file.name),
    type: file.type,
    size: file.size,
    path,
    sourceType: file.sourceType ?? "bank",
  };
}

/**
 * In-memory stub. Persists only for the lifetime of the runtime instance — fine for local
 * dev and wiring up the UI; storage is unavailable here, so it validates, logs (names/sizes
 * only — NEVER contents), and returns a synthetic id.
 */
class MemoryBankStatementStore implements BankStatementStore {
  private seq = 0;

  async submitStatements(
    input: SubmitStatementsInput,
  ): Promise<SubmitStatementsResult> {
    const validationError = validateSubmission(input);
    if (validationError) return { ok: false, error: validationError };

    const id = `bsu_${++this.seq}`;
    // File names/sizes only — never file contents.
    // eslint-disable-next-line no-console
    console.info("[bank-statements] batch received (stub, not persisted)", {
      id,
      leadId: input.leadId,
      accountLabel: input.accountLabel,
      files: input.files.map((f) => ({
        name: sanitizeFilename(f.name),
        size: f.size,
      })),
    });
    return { ok: true, id };
  }

  async submitStatementsForVerifiedCase(
    input: SubmitStatementsForCaseInput,
  ): Promise<SubmitStatementsResult> {
    const validationError = validateCaseSubmission(input);
    if (validationError) return { ok: false, error: validationError };

    const id = `bsu_${++this.seq}`;
    // File names/sizes only — never file contents.
    // eslint-disable-next-line no-console
    console.info(
      "[bank-statements] case batch received (stub, not persisted)",
      {
        id,
        leadId: input.leadId,
        accountLabel: input.accountLabel,
        files: input.files.map((f) => ({
          name: sanitizeFilename(f.name),
          size: f.size,
        })),
      },
    );
    return { ok: true, id };
  }

  async submitStatementsByToken(
    input: SubmitStatementsByTokenInput,
  ): Promise<SubmitStatementsResult> {
    const validationError = validateTokenSubmission(input);
    if (validationError) return { ok: false, error: validationError };

    // The stub CIS store holds its tokens in the same process, so the two singletons
    // agree about what a token means here exactly as the Supabase pair do.
    const leadId = await memoryCisDocumentStore.findLeadForUnexpiredToken(
      input.token,
    );
    if (!leadId) return { ok: false, error: INVALID_TOKEN_ERROR };

    const id = `bsu_${++this.seq}`;
    // File names/sizes only — never file contents, and never the token.
    // eslint-disable-next-line no-console
    console.info(
      "[bank-statements] token batch received (stub, not persisted)",
      {
        id,
        leadId,
        accountLabel: input.accountLabel,
        files: input.files.map((f) => ({
          name: sanitizeFilename(f.name),
          size: f.size,
        })),
      },
    );
    return { ok: true, id };
  }

  async getBatch(): Promise<BatchRow | null> {
    // The stub persists nothing across calls, so there is no batch to return.
    return null;
  }

  async readBatch(): Promise<BatchRead> {
    // ABSENT, never `unreadable`: the stub is perfectly healthy and genuinely holds
    // no batch. Reporting a read failure here would make an unconfigured Supabase
    // look like a broken database, and would alert an operator about it.
    return { kind: "absent" };
  }

  async createSignedUrls(): Promise<(string | null)[]> {
    return [];
  }

  async createSignedUrl(): Promise<string | null> {
    // The stub persists nothing, so there is no object to sign.
    return null;
  }

  async listBatchIdsForLead(): Promise<string[] | null> {
    // The stub persists nothing across calls, so every lead genuinely has zero
    // batches — that is the "[]" case, not a read failure, so null is wrong here.
    return [];
  }
}

export const memoryBankStatementStore: BankStatementStore =
  new MemoryBankStatementStore();

/**
 * Supabase-backed store. Uses the service-role client (RLS-bypassing), so it must only run
 * server-side. Files go to the private `bank-statements` bucket; the row records only
 * non-sensitive metadata (account/period/filenames). consent_at is server-stamped by the
 * route; uploaded_at uses the DB default.
 */
export class SupabaseBankStatementStore implements BankStatementStore {
  constructor(private readonly client: SupabaseClient) {}

  async submitStatements(
    input: SubmitStatementsInput,
  ): Promise<SubmitStatementsResult> {
    const validationError = validateSubmission(input);
    if (validationError) return { ok: false, error: validationError };

    // Bind the upload to the lead: confirm it exists and that the submitting session
    // matches the one stamped on the lead at capture. The leadId (unguessable UUID) is
    // the real secret; the session match is defence-in-depth.
    const { data: lead, error: leadError } = await this.client
      .from("leads")
      .select("id, session_id")
      .eq("id", input.leadId)
      .maybeSingle();
    if (leadError) {
      console.error("[bank-statements] lead lookup failed", leadError.message);
      return {
        ok: false,
        error: "Could not process your upload. Please try again.",
      };
    }
    if (!lead || lead.session_id !== input.sessionId) {
      return { ok: false, error: BINDING_ERROR };
    }

    return await this.writeBatch(
      input.leadId,
      input.sessionId,
      input,
      "customer_session",
    );
  }

  async submitStatementsForVerifiedCase(
    input: SubmitStatementsForCaseInput,
  ): Promise<SubmitStatementsResult> {
    const validationError = validateCaseSubmission(input);
    if (validationError) return { ok: false, error: validationError };

    // NO lead lookup here, and that is not an omission. The session door queries
    // `leads.session_id` because its proof lives on that row; this door's proof is
    // the signed-in session, which the ROUTE has already matched to this lead via
    // findAdoptableCases. Re-reading the row would check nothing extra — a lead id
    // that exists is not a lead id that belongs to this customer.
    //
    // session_id NULL, exactly like the token door: it marks "not the calculator
    // session door", which is what the column means (see 20260812140000).
    return await this.writeBatch(
      input.leadId,
      null,
      input,
      "customer_verified",
    );
  }

  async submitStatementsByToken(
    input: SubmitStatementsByTokenInput,
  ): Promise<SubmitStatementsResult> {
    const validationError = validateTokenSubmission(input);
    if (validationError) return { ok: false, error: validationError };

    // The token IS the ownership proof — it resolves to the lead server-side, so no
    // lead id ever crosses the wire in either direction on this door.
    const leadId = await new SupabaseCisDocumentStore(
      this.client,
    ).findLeadForUnexpiredToken(input.token);
    if (!leadId) return { ok: false, error: INVALID_TOKEN_ERROR };

    // session_id is NULL: this batch had no calculator session, which is the whole
    // reason this door exists. Null therefore reads as "arrived via an upload link".
    return await this.writeBatch(
      leadId,
      null,
      input,
      "customer_token",
      input.token,
    );
  }

  /**
   * Store the files and record the batch. Shared by ALL THREE doors, deliberately: the
   * ownership proof differs above, but what gets written must not, or the three would
   * drift about consent, path layout or file metadata.
   *
   * Takes an already-PROVEN leadId — it performs no ownership check of its own, so it
   * must never be called with a lead id straight off a request.
   */
  private async writeBatch(
    leadId: string,
    sessionId: string | null,
    input: {
      accountId?: string;
      newAccountId?: string;
      accountLabel?: string;
      consent: boolean;
      consentAt: string;
      files: UploadFile[];
    },
    flow: VerifiedCustomerUpload["flow"],
    uploadToken?: string,
  ): Promise<SubmitStatementsResult> {
    if ((await requireAdPurchase(leadId)) !== "allowed")
      return { ok: false, error: "This case is not available yet." };
    const prepared = await prepareUniqueFiles(this.client, leadId, input.files);
    if (!prepared.ok) return prepared;
    if (prepared.files.length === 0)
      return { ok: true, acceptedCount: 0, duplicates: prepared.duplicates };

    // Resolve identity only after ownership is proven, before storing any bytes.
    // Older upload doors remain compatible and keep their batch-only metadata.
    let account: { id: string; label: string } | null = null;
    const family = input.files[0]?.sourceType ?? "bank";
    if (input.accountId || input.newAccountId) {
      if (input.files.some((file) => (file.sourceType ?? "bank") !== family)) {
        return { ok: false, error: "Please send one account at a time." };
      }
      const { data, error } = await this.client.rpc(
        "resolve_statement_account",
        {
          p_lead_id: leadId,
          p_family: family,
          p_account_id: input.accountId ?? null,
          p_new_account_id: input.newAccountId ?? null,
        },
      );
      if (error || !data?.[0]) {
        return {
          ok: false,
          error: "Could not find or create this account. Please try again.",
        };
      }
      account = data[0];
    }

    // One row per batch — a fresh id doubles as the storage-path prefix so files and the
    // recorded batch line up: bank-statements/{lead_id}/{batch_id}/{index}-{filename}.
    // The index prefix ensures uniqueness: the page mounts two drop zones (bank + card),
    // each deduping by name:size:lastModified WITHIN its zone only, so identical
    // filenames from both zones arrive in the same batch. Without the index, both
    // statement.pdf entries would collide on the same path under upsert:true, destroying
    // one file and leaving both entries pointing to the survivor.
    const batchId = crypto.randomUUID();

    // Upload files sequentially to bound Worker memory. upsert:true keeps a retry
    // idempotent per filename WITHIN one entry — see the index prefix below for why
    // that is no longer the same thing as "per file". Do this BEFORE inserting the
    // row so a failed upload never leaves a batch row pointing at missing objects.
    const stored: (ReturnType<typeof fileMetadata> & { sha256: string })[] = [];
    const cleanUploaded = async () => {
      if (!stored.length) return;
      try {
        const { error } = await this.client.storage
          .from(BUCKET)
          .remove(stored.map((file) => file.path));
        if (error)
          console.error(
            "[bank-statements] orphan cleanup failed",
            error.message,
          );
      } catch (error) {
        console.error(
          "[bank-statements] orphan cleanup threw",
          error instanceof Error ? error.message : String(error),
        );
      }
    };
    for (const [index, file] of prepared.files.entries()) {
      const safeName = sanitizeFilename(file.name);
      // The index is part of the path, not just the filename, because the page 5
      // upload form runs TWO independent drop zones (bank + card), each deduping
      // client-side by name:size:lastModified WITHIN its own zone only — nothing
      // stops a bank "statement.pdf" and a card "statement.pdf" landing in the same
      // submission. Both used to derive their path from the filename alone under
      // upsert:true, so the second upload silently overwrote the first one's bytes
      // and BOTH entries in `files` then pointed at the survivor: index 0 (bank) and
      // index 1 (credit_card) resolved to the identical object, so createSignedUrl
      // handed the card statement to the bank pipeline under the bank sourceType —
      // the inverted-identity defect this whole feature exists to prevent, reached
      // with no code defect, by a filename collision. Prefixing the path with this
      // entry's own index makes every stored object unique BY CONSTRUCTION, so the
      // server is never able to overwrite one customer document with another —
      // fixing this client-side (a cross-zone name check) would be a courtesy, not
      // a guarantee, since a route can always be called directly.
      const path = `${leadId}/${batchId}/${index}-${safeName}`;
      const { error: uploadError } = await this.client.storage
        .from(BUCKET)
        .upload(path, file.bytes, { contentType: file.type, upsert: true });
      if (uploadError) {
        await cleanUploaded();
        console.error(
          "[bank-statements] file upload failed",
          uploadError.message,
        );
        return {
          ok: false,
          error: "Couldn't upload one of your files. Please try again.",
        };
      }
      stored.push({ ...fileMetadata(file, path), sha256: file.sha256 });
    }

    // File receipts and their unique fingerprints commit in one transaction.
    let receipt: Awaited<ReturnType<typeof commitDocumentUpload>>;
    try {
      receipt = await commitDocumentUpload(this.client, {
        flow,
        leadId,
        bucket: BUCKET,
        batchId,
        uploadToken,
        files: stored,
        metadata: {
          consentAt: input.consentAt,
          sessionId,
          accountLabel: account?.label ?? (input.accountLabel?.trim() || null),
          ...(account
            ? {
                [family === "bank" ? "bankAccountId" : "cardAccountId"]:
                  account.id,
              }
            : {}),
        },
      });
    } catch (error) {
      await cleanUploaded();
      console.error(
        "[bank-statements] batch insert failed",
        error instanceof Error ? error.message : String(error),
      );
      return {
        ok: false,
        error: "Could not save your upload. Please try again.",
      };
    }
    await removeRejectedFiles(
      this.client,
      BUCKET,
      stored.map((file) => file.path),
      receipt,
    );
    const duplicates = [...prepared.duplicates, ...receipt.duplicates];
    if (receipt.acceptedCount === 0)
      return { ok: true, acceptedCount: 0, duplicates };

    // ⚠️ ONE side effect lives here now; there were two. The "documents received" ops
    // text went with the SMS notifications (Sep 2026), so nothing tells a human that a
    // subbie's statements have landed — the wait now starts unannounced, and the only
    // way to notice is to open /admin. The pipeline kickoff below is untouched.
    //
    // Keep whatever replaces it HERE, at the one point all three doors converge, and
    // not on the routes: per-route wiring produced exactly that bug once, when the
    // alert was called from the token and CIS doors only and stayed silent for a
    // signed-in customer uploading from their own dashboard. Awaited and
    // self-swallowing: the upload has already succeeded and is reported as such.
    try {
      await kickOffStatementPipeline(receipt.id);
    } catch (err) {
      console.error(
        "[bank-statements] pipeline kickoff failed",
        err instanceof Error ? err.message : String(err),
      );
    }

    return {
      ok: true,
      id: receipt.id,
      acceptedCount: receipt.acceptedCount,
      duplicates,
    };
  }

  /**
   * Never throws — wrapped like listBatchIdsForLead/getParsedStatementsForBatch,
   * because live-questions/case-proposals.ts is now a CUSTOMER-facing caller: an
   * uncaught rejection here would propagate past its own (deliberately null-based,
   * not try/catch-based) unavailable check straight to Next's generic error
   * boundary, rather than the retry state the questions page renders for a read
   * failure.
   *
   * KNOWN AND ACCEPTED: `null` means three things — no such row, a query error, or
   * an unexpected throw — so the three admin routes that read `!batch` as 404
   * report `not_found` for what may be a transient outage. That ambiguity PREDATES
   * the try/catch (a query error already returned null); the wrap widened it by one
   * case rather than introducing it, and `console.error` still gives an operator the
   * real cause. Reviewed again on 2026-08-12 and left as is: the fix is a
   * discriminated result instead of `null`, which changes this interface, its
   * in-memory stub, all three routes and `loadCaseProposals` — worth doing when a
   * staff member is actually misled by a `not_found`, not before.
   */
  async getBatch(uploadId: string): Promise<BatchRow | null> {
    // Delegates rather than repeating the query: two copies of this read would be
    // two places to keep the column list and the coercions in step, and they would
    // drift about which one a caller is looking at.
    const read = await this.readBatch(uploadId);
    return read.kind === "found" ? read.batch : null;
  }

  async readBatch(uploadId: string): Promise<BatchRead> {
    try {
      const { data, error } = await this.client
        .from("document_batches")
        .select(
          "id, lead_id, uploaded_at, account_label, bankAccount:statement_accounts!document_batches_bank_account_id_fkey(id,label), cardAccount:statement_accounts!document_batches_card_account_id_fkey(id,label)",
        )
        .eq("id", uploadId)
        .eq("intake_kind", "statement")
        .is("superseded_at", null)
        .maybeSingle();
      if (error) {
        // Message only — never the row.
        console.error("[bank-statements] getBatch read failed", error.message);
        return { kind: "unreadable", error: error.message };
      }
      if (!data) return { kind: "absent" };
      const { data: documentRows, error: documentError } = await this.client
        .from("documents")
        .select(
          "id,file_index,document_type,storage_bucket,storage_path,name,mime_type,size_bytes,sha256",
        )
        .eq("batch_id", uploadId)
        .is("removed_at", null)
        .order("file_index", { ascending: true });
      if (documentError) {
        console.error(
          "[bank-statements] file manifest read failed",
          documentError.message,
        );
        return { kind: "unreadable", error: documentError.message };
      }
      const ordered = [...(documentRows ?? [])].sort(
        (a, b) => a.file_index - b.file_index,
      );
      if (
        ordered.some(
          (file, index) =>
            file.file_index !== index ||
            file.storage_bucket !== BUCKET ||
            !["bank", "credit_card"].includes(file.document_type) ||
            typeof file.storage_path !== "string" ||
            !file.storage_path,
        )
      ) {
        return { kind: "unreadable", error: "Invalid canonical file manifest" };
      }
      return {
        kind: "found",
        batch: {
          id: String(data.id),
          leadId: data.lead_id ? String(data.lead_id) : null,
          // NOT NULL with a database default, so a row always has one; coerced rather
          // than trusted so a malformed value cannot reach a Date comparison as
          // `undefined` and silently make every batch look infinitely stale.
          uploadedAt: String(data.uploaded_at),
          accountLabel: data.account_label ? String(data.account_label) : null,
          // PostgREST returns to-one relations for these foreign keys.
          bankAccount: data.bankAccount as unknown as BatchRow["bankAccount"],
          cardAccount: data.cardAccount as unknown as BatchRow["cardAccount"],
          files: ordered.map((file) => ({
            id: file.id,
            sha256: file.sha256,
            name: String(file.name),
            type: file.mime_type ?? "",
            size: Number(file.size_bytes ?? 0),
            path: file.storage_path,
            sourceType: file.document_type as StatementSourceType,
          })),
        },
      };
    } catch (err) {
      // Belt and braces, same contract as the rest of this class: never throws.
      // ⚠️ THIS IS THE BRANCH A NETWORK-LEVEL FAILURE TAKES, and returning `absent`
      // here would recreate the bug this method exists to fix.
      const message = err instanceof Error ? err.message : String(err);
      console.error(
        "[bank-statements] unexpected failure reading batch",
        message,
      );
      return { kind: "unreadable", error: message };
    }
  }

  /**
   * Generate short-lived signed URLs for a batch's files (server-side, service role).
   * The parse task reads statements this way so the bucket can stay private (signed
   * URLs only, never public). Kept here so the "signed URLs only" contract is
   * satisfiable without a public bucket.
   */
  async createSignedUrls(uploadId: string): Promise<(string | null)[]> {
    const read = await this.readBatch(uploadId);
    if (read.kind !== "found") return [];
    const paths = read.batch.files.map((file) => file.path);
    // NOTE: no `.filter` here. Each slot must stay index-aligned with `paths` /
    // `files` — a dropped null would shift every later URL down by one and pair
    // it with the wrong file. See the interface docblock.
    return await Promise.all(
      paths.map(async (path) => {
        const { data } = await this.client.storage
          .from(BUCKET)
          .createSignedUrl(path, SIGNED_URL_TTL_SECONDS);
        return data?.signedUrl ?? null;
      }),
    );
  }

  async createSignedUrl(
    uploadId: string,
    index: number,
  ): Promise<string | null> {
    const read = await this.readBatch(uploadId);
    if (read.kind !== "found") return null;
    const path = read.batch.files[index]?.path;
    if (!path) return null;

    const { data } = await this.client.storage
      .from(BUCKET)
      .createSignedUrl(path, SIGNED_URL_TTL_SECONDS);
    return data?.signedUrl ?? null;
  }

  /**
   * List a lead's batch ids, newest first (uploaded_at descending — NOT created_at;
   * the table has no such column, and PostgREST 400s on an unknown order column,
   * which this method would then report as a false `null`).
   *
   * Never throws, mirroring getParsedStatementsForBatch's contract: a read failure
   * returns `null` so the caller can tell "could not look" from "uploaded nothing",
   * rather than an exception the caller would have to remember to catch.
   */
  async listBatchIdsForLead(leadId: string): Promise<string[] | null> {
    try {
      const { data, error } = await this.client
        .from("document_batches")
        .select("id")
        .eq("lead_id", leadId)
        .eq("intake_kind", "statement")
        .is("superseded_at", null)
        .order("uploaded_at", { ascending: false });
      if (error) {
        // Message only — never the row.
        console.error(
          "[bank-statements] listBatchIdsForLead read failed",
          error.message,
        );
        return null;
      }
      return (data ?? []).map((row) => String(row.id));
    } catch (err) {
      // Belt and braces, same contract as the rest of this class: never throws.
      console.error(
        "[bank-statements] unexpected failure listing batch ids",
        err instanceof Error ? err.message : String(err),
      );
      return null;
    }
  }
}

/**
 * Return the active bank-statement store for the current environment (server-side only).
 * Supabase when configured; the in-memory stub otherwise (so local dev and tests work
 * with no database).
 */
export function getBankStatementStore(): BankStatementStore {
  const client = getServiceSupabase();
  return client
    ? new SupabaseBankStatementStore(client)
    : memoryBankStatementStore;
}
