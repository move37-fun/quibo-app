/**
 * CIS document upload persistence.
 *
 * Everything that mints an upload link or accepts a document submission goes through
 * `CisDocumentStore`. Use `getCisDocumentStore()` (server-side) to get the right
 * implementation: a Supabase-backed store when the environment is configured, otherwise
 * the in-memory stub (local dev / tests). Call sites never branch on the implementation.
 * Mirrors lib/leads/store.ts and lib/contact/store.ts.
 *
 * This module handles tax-identity PII. It must run server-side only (it reads the
 * service-role client and the encryption key) and must NEVER log UTR, NI, file
 * contents, or the encryption key. Encryption runs inside Postgres via the
 * save_cis_documents_pii RPC (pgp_sym_encrypt) — see the migration.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { MAX_STATEMENT_FILES, UPLOAD_TOKEN_TTL_HOURS } from "@/config/uploads";
import { kickOffCisStatementPipeline } from "@/lib/cis-documents/pipeline-kickoff";
import {
  isNonEmptyText,
  isValidDob,
  isValidNino,
  isValidPostcode,
  isValidUkPhone,
  isValidUtr,
  normalizeNino,
  normalizePostcode,
  sanitizeFilename,
  validateStatementFiles,
} from "@/lib/cis-documents/validation";
import { readEnv } from "@/lib/env";
import { getServiceSupabase } from "@/lib/supabase/server";

const BUCKET = "cis-statements";

/**
 * Metadata recorded per file (never the bytes), mirroring `fileMetadata` in
 * lib/bank-statements/store.ts field for field.
 *
 * Kept identical on purpose: both upload paths land in a private bucket and are read
 * back through the same signing route, so a reader that can handle one shape can
 * handle both. A CIS-only shape would mean two things to learn for one extra field.
 */
export function cisFileMetadata(file: UploadFile, path: string) {
  return {
    name: sanitizeFilename(file.name),
    type: file.type,
    size: file.size,
    path,
  };
}

/** One entry in the `cis_documents.files` jsonb array. */
type StoredFile = ReturnType<typeof cisFileMetadata>;

/**
 * Merge a freshly uploaded batch into whatever `cis_documents.files` already holds,
 * deduped by storage path.
 *
 * ⚠️ EVERY WRITER OF THAT COLUMN MUST GO THROUGH THIS. There are two — the files-only
 * `recordStatements` and the identity-bearing `submitCisDocuments` — and they write the
 * SAME row, in that order, on the ordinary journey: the subbie uploads statements at the
 * calculator's `"cis"` step, and their emailed link still opens the identity form
 * afterwards (deliberately — the files-only step does not claim the token). A writer that
 * replaced the array would therefore delete the calculator batch's metadata while its
 * objects stayed in the bucket, and `getCisParseTarget` PREFERS this array whenever it is
 * non-empty — so those documents would become invisible to the parse route and to the
 * admin ParseRunner. Deterministic, not a race.
 *
 * Dedupe is by path because both writers upload with `upsert: true`, so a retry
 * overwrites the same object and must not add a second entry describing it.
 */
function mergeStoredFiles(
  existing: StoredFile[],
  incoming: StoredFile[],
): StoredFile[] {
  const merged = [...existing];
  for (const meta of incoming) {
    if (!merged.some((f) => f.path === meta.path)) merged.push(meta);
  }
  return merged;
}

// The portable file shape now lives in lib/uploads/files.ts (shared with the
// bank-statement flow); re-exported so `import { UploadFile } from ".../cis-documents/store"`
// keeps resolving.
export type { UploadFile } from "@/lib/uploads/files";

import type { UploadFile } from "@/lib/uploads/files";

/**
 * Why a mint failed, as a stable token rather than prose.
 *
 * `error` below is human copy and gets reworded; a caller that needs to branch (the admin
 * route maps "lead doesn't exist" to 404 and "BASE_URL unset" to 503) must not do it by
 * string-matching that copy, because the coupling breaks silently the next time the wording
 * changes. Mirrors the `reason` discriminant createLoginLink() already returns in
 * lib/admin/admins.ts.
 */
export type CreateLinkReason =
  /** No lead id supplied. */
  | "invalid"
  /** BASE_URL isn't set, so no absolute link can be built. */
  | "not_configured"
  /** No lead with that id. */
  | "not_found"
  /** The lookup or the insert errored. */
  | "failed";

export interface CreateLinkResult {
  ok: boolean;
  /** Full absolute link to send over WhatsApp, e.g. https://quibo.co.uk/upload/<token>. */
  link?: string;
  /**
   * The raw token behind `link`, so a caller can build a link to a DIFFERENT surface
   * on the SAME token — `/estimate/<token>` — instead of minting a second one.
   *
   * Reusing the token is the point: nothing dedupes unspent tokens, revocation is
   * defined as closing every door a token opens, and a separately minted estimate
   * token would be a door revocation does not close. Set on every `ok: true` return.
   *
   * ⚠️ NEVER LOG IT AND NEVER PUT IT IN AUDIT METADATA. The token is the credential —
   * it authorises uploading this subbie's UTR, NI number and identity documents — so
   * a trail carrying it becomes a way in rather than a record of one. The audit rows
   * for a mint deliberately carry the lifetime and the origin and nothing else.
   */
  token?: string;
  error?: string;
  /** Machine-readable failure cause. Set on every `ok: false` return. */
  reason?: CreateLinkReason;
}

/** Outcome of resolving a token for the upload page. Never carries any PII. */
export type ResolveTokenResult =
  | { status: "valid" }
  | { status: "not_found" }
  | { status: "expired" }
  | { status: "used" };

export interface SubmitInput {
  token: string;
  utr: string;
  ni: string;
  // SA100 page TR 1 personal details — return-quality identity, captured fresh (not
  // reused from the marketing lead). All PII, encrypted server-side via the RPC.
  fullName: string;
  dateOfBirth: string; // ISO "YYYY-MM-DD" (from an <input type="date">)
  address: string;
  postcode: string;
  phone: string;
  consent: boolean;
  files: UploadFile[];
}

export interface SubmitResult {
  ok: boolean;
  error?: string;
}

/**
 * A files-only CIS statement batch from the in-calculator step (Rich's page 4).
 *
 * Deliberately carries NO identity: no UTR, NI, name, date of birth or address. Those
 * are collected once, later, by `prepare_return` for the SA100. Asking for a National
 * Insurance number before the subbie has seen their refund figure is the thing Rich's
 * v3.3 pack calls capturing too much.
 */
export interface RecordStatementsInput {
  leadId: string;
  /** qb_sid at upload time — must match the session stamped on the lead at capture. */
  sessionId: string;
  consent: boolean;
  /** Server-stamped ISO string; never read from the client. */
  consentAt: string;
  files: UploadFile[];
}

/**
 * The same files-only batch, proved by the upload TOKEN instead of a session.
 *
 * ⛔ NO `leadId`, DELIBERATELY. The token resolves to one server-side; accepting an id
 * here would turn an unguessable-secret binding into a client-supplied one — the same
 * rule POST /api/bank-statements/submit-by-token states for its own door.
 */
export interface RecordStatementsByTokenInput {
  token: string;
  consent: boolean;
  /** Server-stamped ISO string; never read from the client. */
  consentAt: string;
  files: UploadFile[];
}

export interface RecordStatementsResult {
  ok: boolean;
  error?: string;
}

/**
 * The token variant's result, which also names the lead the token resolved to.
 *
 * ⚠️ Returned so the ROUTE can send the ops "documents received" alert, which the
 * session variant sends with the lead id it was handed. Without this the token door
 * would silently lose that alert — a worse outcome than the id crossing a boundary it
 * never actually crosses: the caller is our own server route, the value never reaches a
 * client, and the caller already proved ownership of that lead by holding the token.
 */
export interface RecordStatementsByTokenResult extends RecordStatementsResult {
  leadId?: string;
}

export interface CisDocumentStore {
  /** Mint a single-use, expiring upload link for an existing lead. */
  createUploadLink(leadId: string): Promise<CreateLinkResult>;
  /** Classify a token for the upload page (valid / not found / expired / used). */
  resolveToken(token: string): Promise<ResolveTokenResult>;
  /** Accept a completed submission: validate, upload files, encrypt + claim the token. */
  submitCisDocuments(input: SubmitInput): Promise<SubmitResult>;

  /**
   * Record a files-only statement batch for a lead, from the in-calculator step.
   *
   * ⚠️ MUST NOT CLAIM THE TOKEN. It stamps `statements_received_at`, never
   * `submitted_at`, so `resolveToken` still reports `valid` afterwards and the
   * subbie's emailed link keeps opening both the CIS submission and the repeatable
   * bank-statement door. It never writes the identity columns.
   */
  recordStatements(
    input: RecordStatementsInput,
  ): Promise<RecordStatementsResult>;

  /**
   * The same files-only batch, proved by the upload TOKEN rather than a session.
   *
   * Added 10 Sep 2026, when the tokenised page stopped leading with the
   * identity-bearing form: a subbie sent there straight after capture has no session
   * id, and identity now waits until prepare-return. Stamps `statements_received_at`
   * and NEVER `submitted_at`, so the link keeps working.
   */
  recordStatementsByToken(
    input: RecordStatementsByTokenInput,
  ): Promise<RecordStatementsByTokenResult>;

  /**
   * Resolve an UNEXPIRED upload token to the lead it was minted for, or null.
   *
   * Exists so the bank-statement flow can accept an upload against the same link
   * without reaching into this module's table itself — `upload_token` lives on
   * `cis_documents`, so the rule for what a token means belongs here, next to the
   * mint and the single-use claim, rather than being re-implemented by a second
   * store that would drift about expiry.
   *
   * DELIBERATELY IGNORES `submitted_at`, which is the one way this differs from
   * resolveToken. Single-use is a property of the CIS submission (it carries UTR /
   * NI / DOB and is claimed atomically), NOT of the link. Bank statements are
   * explicitly repeatable — one batch per account, many rows per lead — so burning
   * the token on the CIS half would silently close a door the subbie was told they
   * could come back through. Expiry is what bounds this one; see the scope note on
   * `upload_link_generated` in lib/admin/audit.ts, which a leaked link now widens.
   *
   * DOES honour revocation, unlike `submitted_at` above — the two are ignored for
   * opposite reasons. Revocation is staff withdrawing the link altogether (the
   * off-switch the 90-day TTL depends on), so it must close every door the token
   * opens, this one included, or "revoke" would only stop the CIS submission and
   * leave the bank-statement door open on the same token.
   *
   * Returns null for unknown, expired, revoked, or unreadable — the caller cannot
   * tell these apart on purpose, because the customer-facing message must not
   * either.
   */
  findLeadForUnexpiredToken(token: string): Promise<string | null>;

  /**
   * The inverse of `findLeadForUnexpiredToken`: the live upload token for a lead,
   * or null when there is not one.
   *
   * Honours `revoked_at` and `token_expires_at` and DELIBERATELY IGNORES
   * `submitted_at`, exactly as its sibling does and for the same reason: the CIS
   * submission being single-use must not close the repeatable bank-statement door,
   * and a subbie who already submitted is precisely the person trying to get back
   * in.
   *
   * ⚠️ THE RETURN VALUE IS A CREDENTIAL. Callers must not put it in a response
   * body, a log line, or storage. Two egresses are sanctioned: a redirect
   * `Location` header, and — since Stage 2 (`lib/leads/return-link.ts`, the first
   * production caller of this method) — an SMS built from it and sent to the
   * MOBILE ALREADY ON THE LEAD. What makes the second one safe is that it
   * discloses nothing new: it is the same credential this subbie was already
   * given, going to the same number we already hold, and it is never logged on the
   * way. The three prohibitions above are unchanged. Returns null for unknown,
   * expired, revoked or unreadable, which the caller cannot tell apart on purpose.
   */
  findActiveTokenForLead(leadId: string): Promise<string | null>;

  /**
   * Revoke every live upload link for a lead. Idempotent: revoking twice is not an
   * error, and already-revoked rows keep their original `revoked_at`.
   *
   * Scoped to the LEAD, not to one token, because nothing dedupes unspent tokens —
   * a lead can hold several live links, and revoking one while leaving the rest
   * open would give false assurance.
   */
  revokeUploadLink(leadId: string): Promise<{ ok: boolean; revoked: number }>;

  /**
   * Record that this token's subbie has no CIS statements to send.
   *
   * ⛔ RESOLVES THE LEAD FROM THE TOKEN, exactly as `findLeadForUnexpiredToken`
   * does, and takes no lead id from any caller: this is written from an
   * unauthenticated POST, and a body-supplied lead id would let anyone mark a
   * stranger's case as skipped.
   *
   * Idempotent: a row already carrying a timestamp keeps it, so a double-tap or a
   * retried request does not move the recorded moment.
   *
   * Returns false for an unknown, expired or revoked token AND for a write error.
   * The caller must answer identically either way.
   *
   * ⛔ NO CALLER SINCE 21 SEP 2026, AND UNLIKE `cisSkippedAt` BELOW THIS ONE IS
   * NOT WAITING FOR ONE. Its only caller was `POST /api/upload/cis-skip`, which
   * went with the "I have no CIS statements" control on the same day: all three
   * document zones are simply optional now, so declining is sending nothing and
   * there is no event left to record. Kept for one release only so the column's
   * existing staging rows still have a documented writer; delete both methods,
   * the column read in `lib/case-status/store.ts` and `JourneyKnowledge.cisSkipped`
   * together, since nothing reads any of them.
   */
  recordCisSkip(token: string): Promise<boolean>;

  /**
   * When this lead FIRST said they have no CIS statements to send, or null if
   * they have not said.
   *
   * A lead can hold several `cis_documents` rows — admin re-mints links, and
   * `revokeUploadLink` is scoped to the LEAD rather than to one token for
   * exactly that reason — so more than one row can carry a stamp. This returns
   * the EARLIEST stamp across all of them, the reading consistent with "first
   * stamp wins", which is the property `recordCisSkip`'s own write already has.
   * Both implementations must order/compare on `cis_skipped_at` ascending and
   * take the minimum, never "the most recently created row" (that reading
   * returns the LATER of two recorded skips once a lead holds more than one
   * stamped row). It could never report "not skipped": the query filters
   * `cis_skipped_at is not null` before ordering, so a freshly minted row is
   * out of the running before the sort runs, and re-minting a link therefore
   * cannot un-skip anyone.
   *
   * ⛔ THIS IS NOT AN ARRIVAL MARKER. `submitted_at` and `statements_received_at`
   * both mean documents are here; this means they never will be. Any "have we
   * got their CIS documents?" reader must keep consulting those two and must
   * NOT consult this one — see the migration's column comment for the full
   * warning this is copied from.
   *
   * ⛔ ORPHANED, NOT DEAD. No production caller today — `loadCaseArtefacts`
   * reads the column directly inside its own batched query instead of calling
   * this method (lib/case-status/store.ts's `skipped` count, added on this
   * same branch). It exists here so `recordCisSkip`'s write has a read-back
   * to prove it in tests. Do not delete it as unused.
   */
  cisSkippedAt(leadId: string): Promise<string | null>;
}

/** Friendly, non-revealing message for any invalid/expired/used token on submit. */
const INVALID_TOKEN_MESSAGE =
  "This link has already been used or has expired. Ask Quibo for a fresh one.";

/** Server-side shape validation shared by both implementations (never trusts the client). */
function validateSubmission(input: SubmitInput): string | null {
  if (!isValidUtr(input.utr))
    return "That UTR doesn't look right. It should be 10 digits.";
  if (!isValidNino(input.ni))
    return "That National Insurance number doesn't look right.";
  if (!isNonEmptyText(input.fullName)) return "Please enter your full name.";
  if (!isValidDob(input.dateOfBirth))
    return "Please enter a valid date of birth.";
  if (!isNonEmptyText(input.address)) return "Please enter your address.";
  if (!isValidPostcode(input.postcode))
    return "That postcode doesn't look right.";
  if (!isValidUkPhone(input.phone))
    return "That phone number doesn't look right.";
  if (!input.consent) return "Please tick the box to agree before submitting.";
  return validateStatementFiles(input.files);
}

/** Shape validation for a files-only batch. Never trusts the client's own guard. */
function validateStatementsOnly(input: RecordStatementsInput): string | null {
  if (!input.leadId || input.leadId.trim().length === 0) {
    return "A lead id is required.";
  }
  if (!input.sessionId || input.sessionId.trim().length === 0) {
    return "We couldn't match this upload to your session. Please start again.";
  }
  if (!input.consent) {
    return "Please tick the box so we can store and check your statements.";
  }
  return validateStatementFiles(input.files, MAX_STATEMENT_FILES);
}

/**
 * In-memory stub. Persists only for the lifetime of the runtime instance — fine for
 * local dev and wiring up the UI; encryption and storage are unavailable here, so it
 * logs and no-ops. NEVER logs UTR / NI / file contents, even in dev.
 */
export class MemoryCisDocumentStore implements CisDocumentStore {
  // token -> { used, revoked, leadId, statementsReceivedAt, cisSkippedAt } so
  // resolveToken/submit/recordStatements/recordCisSkip behave during a dev session.
  // leadId is held so findLeadForUnexpiredToken can answer without a database.
  private tokens = new Map<
    string,
    {
      used: boolean;
      revoked: boolean;
      leadId: string;
      statementsReceivedAt?: string;
      cisSkippedAt?: string;
    }
  >();

  async createUploadLink(leadId: string): Promise<CreateLinkResult> {
    if (!leadId || leadId.trim().length === 0) {
      return { ok: false, error: "A lead id is required.", reason: "invalid" };
    }
    const token = crypto.randomUUID();
    this.tokens.set(token, { used: false, revoked: false, leadId });
    const base = (readEnv("BASE_URL") ?? "http://localhost:3000").replace(
      /\/+$/,
      "",
    );
    const link = `${base}/upload/${token}`;
    // eslint-disable-next-line no-console
    console.info("[cis] upload link minted (stub, not persisted)", {
      leadId,
      token,
    });
    return { ok: true, link, token };
  }

  async resolveToken(token: string): Promise<ResolveTokenResult> {
    const entry = this.tokens.get(token);
    if (!entry) return { status: "not_found" };
    // A revoked token reports as expired, never as a distinct status: the
    // customer-facing copy must not let a subbie tell a revocation apart from a
    // lapsed link.
    if (entry.revoked) return { status: "expired" };
    return entry.used ? { status: "used" } : { status: "valid" };
  }

  /**
   * Stub tokens never expire, so a known token always resolves — used or not — UNLESS
   * revoked. Revocation DOES gate this path, unlike `submitted_at`: the two ignore
   * different things for different reasons. `submitted_at` is skipped because the CIS
   * submission being single-use must not close the door on the (separate, repeatable)
   * bank-statement upload. Revocation is the opposite case — staff withdrawing the link
   * entirely — so it must close every door the token opens, this one included, or
   * "revoke" would only half work.
   */
  async findLeadForUnexpiredToken(token: string): Promise<string | null> {
    const entry = this.tokens.get(token);
    if (!entry || entry.revoked) return null;
    return entry.leadId;
  }

  /**
   * The inverse scan: find the live token minted for a lead. `used` is not
   * consulted, matching `findLeadForUnexpiredToken` — a spent CIS submission
   * must not hide the (still-repeatable) bank-statement door on the same link.
   */
  async findActiveTokenForLead(leadId: string): Promise<string | null> {
    if (!leadId || leadId.trim().length === 0) return null;
    for (const [token, entry] of this.tokens) {
      if (entry.leadId === leadId && !entry.revoked) return token;
    }
    return null;
  }

  async revokeUploadLink(
    leadId: string,
  ): Promise<{ ok: boolean; revoked: number }> {
    let revoked = 0;
    for (const entry of this.tokens.values()) {
      if (entry.leadId === leadId && !entry.revoked) {
        entry.revoked = true;
        revoked += 1;
      }
    }
    return { ok: true, revoked };
  }

  /**
   * Delegates validity to `findLeadForUnexpiredToken` (rather than re-deriving
   * "unrevoked" inline) so the two cannot drift — the memory double models no
   * expiry, but revocation gates this exactly as it gates the Supabase sibling.
   * A row already carrying a timestamp keeps it (first stamp wins).
   */
  async recordCisSkip(token: string): Promise<boolean> {
    const leadId = await this.findLeadForUnexpiredToken(token);
    if (!leadId) return false;
    const entry = this.tokens.get(token);
    if (!entry) return false;
    entry.cisSkippedAt = entry.cisSkippedAt ?? new Date().toISOString();
    return true;
  }

  /** See the interface doc comment: returns the EARLIEST stamp across every row this lead holds. */
  async cisSkippedAt(leadId: string): Promise<string | null> {
    let earliest: string | null = null;
    for (const entry of this.tokens.values()) {
      if (
        entry.leadId === leadId &&
        entry.cisSkippedAt &&
        (!earliest || entry.cisSkippedAt < earliest)
      ) {
        earliest = entry.cisSkippedAt;
      }
    }
    return earliest;
  }

  async submitCisDocuments(input: SubmitInput): Promise<SubmitResult> {
    const validationError = validateSubmission(input);
    if (validationError) return { ok: false, error: validationError };

    const entry = this.tokens.get(input.token);
    if (!entry) return { ok: false, error: INVALID_TOKEN_MESSAGE };
    // Refuse a revoked token BEFORE accepting anything — this is the door revocation
    // exists to close (UTR, NI, DOB, address, phone, files), unlike
    // findLeadForUnexpiredToken's bank-statement door, which shares the same reasoning.
    // Same non-revealing message as "used"/expired: the caller must not be able to tell
    // which of the three it was.
    if (entry.revoked) return { ok: false, error: INVALID_TOKEN_MESSAGE };
    if (entry.used) return { ok: false, error: INVALID_TOKEN_MESSAGE };

    entry.used = true;
    // File names/sizes only — never UTR / NI or the SA100 identity fields.
    // eslint-disable-next-line no-console
    console.info("[cis] submission received (stub, not persisted)", {
      token: input.token,
      files: input.files.map((f) => ({
        name: sanitizeFilename(f.name),
        size: f.size,
      })),
    });
    return { ok: true };
  }

  async recordStatements(
    input: RecordStatementsInput,
  ): Promise<RecordStatementsResult> {
    const validationError = validateStatementsOnly(input);
    if (validationError) return { ok: false, error: validationError };

    // No `leads` table here, so the session↔lead binding cannot be checked: the
    // Supabase implementation owns it, exactly as it owns encryption and storage.
    // Shape only, and never a log line naming a file or a token.
    //
    // `.reverse()` before `.find()` so the stub picks the MOST RECENTLY minted
    // live token, matching SupabaseCisDocumentStore's `order("created_at", { ascending:
    // false }).limit(1)` — Map iteration order is insertion order, so the last-inserted
    // matching entry is the first one found after reversing. Fixed 2026-09-07 (review
    // fix round 1): picking "any" non-revoked token let the stub pass tests the real
    // implementation would fail if a lead ever held two live tokens.
    const existing = [...this.tokens.entries()]
      .reverse()
      .find(([, v]) => v.leadId === input.leadId && !v.revoked);
    if (existing) {
      existing[1].statementsReceivedAt =
        existing[1].statementsReceivedAt ?? input.consentAt;
      return { ok: true };
    }
    // Fixed 2026-09-07 (review fix round 1): this branch used to return { ok: true }
    // without stamping statementsReceivedAt, so the stub disagreed with the column
    // it stands in for — a dev session minting a fresh link here would show as
    // "no documents yet" even though recordStatements just succeeded.
    const minted = await this.createUploadLink(input.leadId);
    if (!minted.ok) return { ok: false, error: minted.error };
    const mintedEntry = minted.token
      ? this.tokens.get(minted.token)
      : undefined;
    if (mintedEntry) mintedEntry.statementsReceivedAt = input.consentAt;
    return { ok: true };
  }

  async recordStatementsByToken(
    input: RecordStatementsByTokenInput,
  ): Promise<RecordStatementsByTokenResult> {
    const validationError = validateStatementsOnly({
      leadId: "token",
      sessionId: "token",
      consent: input.consent,
      consentAt: input.consentAt,
      files: input.files,
    });
    if (validationError) return { ok: false, error: validationError };

    // The token IS the lookup here, so there is nothing to choose between and nothing
    // to mint — unlike the session variant above, which has to find a live link first.
    // No expiry in the stub's entry shape — it models `used` and `revoked` only, and
    // the Supabase implementation owns `token_expires_at` exactly as it owns storage
    // and encryption. Checking a field that does not exist here would be a fiction.
    const entry = this.tokens.get(input.token);
    if (!entry || entry.revoked) {
      return {
        ok: false,
        error: "This link has expired. Ask Quibo for a fresh one.",
      };
    }

    // ⛔ `used` IS DELIBERATELY NOT SET. That flag stands in for `submitted_at`, which
    // only the identity-bearing submission claims — a files-only upload must leave the
    // subbie's own link working, and the stub has to agree with the column it models or
    // a dev session would see the link die after an upload that never spent it.
    entry.statementsReceivedAt = entry.statementsReceivedAt ?? input.consentAt;
    // Returned for the same reason the Supabase implementation returns it: the route
    // needs it for the ops alert, and a stub that withheld it would make that alert
    // untestable without a database.
    return { ok: true, leadId: entry.leadId };
  }
}

export const memoryCisDocumentStore: CisDocumentStore =
  new MemoryCisDocumentStore();

/**
 * Supabase-backed store. Uses the service-role client (RLS-bypassing), so it must only
 * run server-side. Reads use explicit non-PII column lists; the bytea PII columns are
 * never selected. Encryption + single-use token claim happen atomically in Postgres.
 */
export class SupabaseCisDocumentStore implements CisDocumentStore {
  constructor(private readonly client: SupabaseClient) {}

  async createUploadLink(leadId: string): Promise<CreateLinkResult> {
    if (!leadId || leadId.trim().length === 0) {
      return { ok: false, error: "A lead id is required.", reason: "invalid" };
    }

    const base = readEnv("BASE_URL")?.replace(/\/+$/, "");
    if (!base) {
      // No silent localhost fallback — a relative/localhost link must never reach WhatsApp.
      console.error(
        "[cis] BASE_URL is not configured; cannot mint an absolute link",
      );
      return {
        ok: false,
        error: "Upload links aren't configured. Please try again later.",
        reason: "not_configured",
      };
    }

    // Confirm the lead exists before minting a link against it.
    const { data: lead, error: leadError } = await this.client
      .from("leads")
      .select("id")
      .eq("id", leadId)
      .maybeSingle();
    if (leadError) {
      console.error("[cis] lead lookup failed", leadError.message);
      return {
        ok: false,
        error: "Could not create the link. Please try again.",
        reason: "failed",
      };
    }
    if (!lead)
      return { ok: false, error: "No matching lead.", reason: "not_found" };

    const token = crypto.randomUUID();
    const expiresAt = new Date(
      Date.now() + UPLOAD_TOKEN_TTL_HOURS * 3600_000,
    ).toISOString();

    const { error: insertError } = await this.client
      .from("cis_documents")
      .insert({
        lead_id: leadId,
        upload_token: token,
        token_expires_at: expiresAt,
      });
    if (insertError) {
      console.error("[cis] link insert failed", insertError.message);
      return {
        ok: false,
        error: "Could not create the link. Please try again.",
        reason: "failed",
      };
    }

    return { ok: true, link: `${base}/upload/${token}`, token };
  }

  async resolveToken(token: string): Promise<ResolveTokenResult> {
    if (!token) return { status: "not_found" };

    // Explicit non-PII columns only — the utr_encrypted / ni_encrypted bytea is never read.
    const { data, error } = await this.client
      .from("cis_documents")
      .select("token_expires_at, submitted_at, revoked_at")
      .eq("upload_token", token)
      .maybeSingle();

    if (error) {
      console.error("[cis] token lookup failed", error.message);
      return { status: "not_found" };
    }
    if (!data) return { status: "not_found" };
    // A revoked token is reported exactly like an elapsed expiry — no new status —
    // so the customer sees the same friendly "expired" panel either way.
    if (data.revoked_at) return { status: "expired" };
    if (data.submitted_at) return { status: "used" };
    if (new Date(data.token_expires_at).getTime() <= Date.now())
      return { status: "expired" };
    return { status: "valid" };
  }

  async findLeadForUnexpiredToken(token: string): Promise<string | null> {
    if (!token) return null;

    // lead_id + expiry + revocation. The bytea PII columns are never selected here,
    // same as resolveToken — the caller needs a lead to file a batch against, nothing
    // more.
    const { data, error } = await this.client
      .from("cis_documents")
      .select("lead_id, token_expires_at, revoked_at")
      .eq("upload_token", token)
      .maybeSingle();

    if (error) {
      // Message only, never the row. A read failure reads as "no such token" to the
      // caller by design: distinguishing them would let a prober tell a real token
      // from a bogus one by watching which error came back.
      console.error("[cis] token lead lookup failed", error.message);
      return null;
    }
    if (!data?.lead_id) return null;
    // NB: `submitted_at` is deliberately not consulted — see the interface docblock.
    // `revoked_at` IS consulted, unlike `submitted_at`: revocation must close the
    // bank-statement door too, or it would only half withdraw the link.
    if (data.revoked_at) return null;
    if (new Date(data.token_expires_at).getTime() <= Date.now()) return null;
    return String(data.lead_id);
  }

  /**
   * The inverse lookup: the most recently minted live token for a lead. Mirrors
   * `findLeadForUnexpiredToken`'s failure posture (message-only logging, null for
   * every "can't answer" case) and deliberately does not consult `submitted_at` —
   * see the interface docblock.
   */
  async findActiveTokenForLead(leadId: string): Promise<string | null> {
    if (!leadId) return null;

    const { data, error } = await this.client
      .from("cis_documents")
      .select("upload_token, token_expires_at, revoked_at")
      .eq("lead_id", leadId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      // Message only, never the row and never the token.
      console.error("[cis] active token lookup failed", error.message);
      return null;
    }
    if (!data?.upload_token) return null;
    // `submitted_at` is deliberately not consulted; `revoked_at` is.
    if (data.revoked_at) return null;
    if (new Date(data.token_expires_at).getTime() <= Date.now()) return null;
    return String(data.upload_token);
  }

  async revokeUploadLink(
    leadId: string,
  ): Promise<{ ok: boolean; revoked: number }> {
    // Only stamp rows that aren't already revoked — an already-revoked row keeps
    // its original revoked_at, and this makes the count meaningful (it reports
    // rows newly revoked by THIS call, not every revoked row for the lead).
    const { data, error } = await this.client
      .from("cis_documents")
      .update({ revoked_at: new Date().toISOString() })
      .eq("lead_id", leadId)
      .is("revoked_at", null)
      .select("id");
    if (error) {
      console.error("[cis] revoke upload link failed", error.message);
      return { ok: false, revoked: 0 };
    }
    return { ok: true, revoked: data?.length ?? 0 };
  }

  /**
   * Validity is the SAME predicate `findLeadForUnexpiredToken` applies (row
   * exists, lead_id set, unrevoked, unexpired) — reused rather than re-derived, so
   * the two cannot drift on what makes a token live. The write is additionally
   * guarded by `.is("cis_skipped_at", null)` so a second call cannot move an
   * already-recorded moment; a valid token that is already stamped still reports
   * true, because the row IS stamped, just not by this call.
   */
  async recordCisSkip(token: string): Promise<boolean> {
    const leadId = await this.findLeadForUnexpiredToken(token);
    if (!leadId) return false;

    const { error } = await this.client
      .from("cis_documents")
      .update({ cis_skipped_at: new Date().toISOString() })
      .eq("upload_token", token)
      .is("cis_skipped_at", null);
    if (error) {
      // Message only, never the token.
      console.error("[cis] record skip failed", error.message);
      return false;
    }
    return true;
  }

  /**
   * See the interface doc comment: returns the EARLIEST stamp across every row
   * this lead holds. Orders ascending on `cis_skipped_at` itself (NOT
   * `created_at` — a lead's oldest ROW is not necessarily the one holding the
   * oldest skip) and takes the first, so a lead re-minted a link after already
   * skipping still reads as skipped at the original moment.
   */
  async cisSkippedAt(leadId: string): Promise<string | null> {
    if (!leadId) return null;

    const { data, error } = await this.client
      .from("cis_documents")
      .select("cis_skipped_at")
      .eq("lead_id", leadId)
      .not("cis_skipped_at", "is", null)
      .order("cis_skipped_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (error) {
      console.error("[cis] cis skipped lookup failed", error.message);
      return null;
    }
    return data?.cis_skipped_at ? String(data.cis_skipped_at) : null;
  }

  async submitCisDocuments(input: SubmitInput): Promise<SubmitResult> {
    const validationError = validateSubmission(input);
    if (validationError) return { ok: false, error: validationError };

    const key = readEnv("SUPABASE_PII_ENCRYPTION_KEY");
    if (!key) {
      console.error(
        "[cis] SUPABASE_PII_ENCRYPTION_KEY is not configured; refusing to store PII",
      );
      return {
        ok: false,
        error: "Uploads aren't configured. Please try again later.",
      };
    }

    // Pre-check the token: fail fast and get lead_id for the storage prefix, and avoid
    // uploading files against a token the RPC would reject anyway. The RPC's WHERE
    // clause (revoked_at is null and submitted_at is null and token_expires_at > now())
    // is still the AUTHORITATIVE guard — this is a fast path, not the only check.
    //
    // `files` is projected here, and NOT in a second read, because the append below
    // needs whatever the row already holds and this query is already being made. It
    // does mean the read-then-write window spans the uploads — the same non-atomic
    // window recordStatements has, documented as a known limit there.
    const { data: row, error: lookupError } = await this.client
      .from("cis_documents")
      .select("lead_id, token_expires_at, submitted_at, revoked_at, files")
      .eq("upload_token", input.token)
      .maybeSingle();
    if (lookupError) {
      console.error("[cis] submit token lookup failed", lookupError.message);
      return {
        ok: false,
        error: "Could not process your upload. Please try again.",
      };
    }
    if (
      !row?.lead_id ||
      row.revoked_at ||
      row.submitted_at ||
      new Date(row.token_expires_at).getTime() <= Date.now()
    ) {
      return { ok: false, error: INVALID_TOKEN_MESSAGE };
    }

    // Upload files FIRST (before stamping submitted_at), sequentially to bound Worker
    // memory. upsert:true keeps a same-link retry idempotent per filename. If anything
    // fails the token stays unburned, so the subbie can resubmit the whole form.
    const stored: StoredFile[] = [];
    for (const file of input.files) {
      const path = `${row.lead_id}/${input.token}/${sanitizeFilename(file.name)}`;
      const { error: uploadError } = await this.client.storage
        .from(BUCKET)
        .upload(path, file.bytes, { contentType: file.type, upsert: true });
      if (uploadError) {
        console.error("[cis] file upload failed", uploadError.message);
        return {
          ok: false,
          error: "Couldn't upload one of your files. Please try again.",
        };
      }
      stored.push(cisFileMetadata(file, path));
    }

    // Record WHAT was uploaded, before the RPC claims the token. The order is the
    // point: the objects are in the bucket by now whether or not the claim then
    // succeeds, so this column describes storage truthfully either way. Writing it
    // after a successful claim would leave a resubmittable token whose files exist
    // and are unrecorded — the exact gap this column closes.
    //
    // A FAILURE HERE IS NOT FATAL, deliberately. The submission is the customer's
    // entire journey; losing it over file metadata nothing displays yet would be far
    // the worse outcome, and the degradation is precisely the state every row was in
    // before this column existed — an empty array, with the bucket listing still
    // authoritative (lib/admin/files.ts enumerates by prefix). Same instinct as the
    // lead-form message row: record what you can, but never let the record break the
    // thing it is recording.
    //
    // APPENDED, never replaced — see mergeStoredFiles. This row very often already
    // carries the calculator's files-only batch, and replacing the array would delete
    // it from the one place getCisParseTarget looks first.
    const existingFiles = Array.isArray(row.files)
      ? (row.files as StoredFile[])
      : [];
    const { error: filesError } = await this.client
      .from("cis_documents")
      .update({ files: mergeStoredFiles(existingFiles, stored) })
      .eq("upload_token", input.token);
    if (filesError) {
      // Message only — never a path, and never the token.
      console.error("[cis] file metadata not recorded", filesError.message);
    }

    // Encrypt UTR/NI + the SA100 identity fields and atomically claim the token, in
    // Postgres. Values are trimmed/normalised here; p_key and all PII args are never
    // logged.
    //
    // p_employer_ref IS ALWAYS NULL and the field is no longer collected (Aaron,
    // 2026-08-10: "If you mean on the front page I don't think we need it"). The RPC
    // parameter and the employer_ref_encrypted column are LEFT IN PLACE deliberately —
    // dropping them means a migration against the shared quibo-test database, which has
    // already caused a develop deploy to fail at "Apply database migrations", for a
    // column verified to hold 0 values across all 47 rows on quibo-live. Passing null
    // keeps the schema quiet and stores nothing. Drop it in a dedicated migration if the
    // column is ever tidied up.
    const { error: rpcError } = await this.client.rpc(
      "save_cis_documents_pii",
      {
        p_token: input.token,
        p_utr: input.utr.trim(),
        p_ni: normalizeNino(input.ni),
        p_full_name: input.fullName.trim(),
        p_date_of_birth: input.dateOfBirth.trim(),
        p_address: input.address.trim(),
        p_postcode: normalizePostcode(input.postcode),
        p_phone: input.phone.trim(),
        p_employer_ref: null,
        p_key: key,
      },
    );
    if (rpcError) {
      // The static 'cis_upload_invalid_token' marker means lost the single-use race /
      // expired between pre-check and now. Map to the friendly message; never log args.
      if (rpcError.message.includes("cis_upload_invalid_token")) {
        return { ok: false, error: INVALID_TOKEN_MESSAGE };
      }
      console.error("[cis] save_cis_documents_pii failed");
      return {
        ok: false,
        error: "Could not save your details. Please try again.",
      };
    }

    return { ok: true };
  }

  async recordStatements(
    input: RecordStatementsInput,
  ): Promise<RecordStatementsResult> {
    const validationError = validateStatementsOnly(input);
    if (validationError) return { ok: false, error: validationError };

    // Bind the upload to the lead: the leadId (unguessable UUID) is the real secret,
    // the session match is defence-in-depth. Same check as the bank-statement session
    // door — see lib/bank-statements/store.ts.
    const { data: lead, error: leadError } = await this.client
      .from("leads")
      .select("id, session_id")
      .eq("id", input.leadId)
      .maybeSingle();
    if (leadError) {
      console.error("[cis] lead lookup failed", leadError.message);
      return {
        ok: false,
        error: "Could not process your upload. Please try again.",
      };
    }
    if (!lead || lead.session_id !== input.sessionId) {
      return {
        ok: false,
        error:
          "We couldn't match this upload to your session. Please start again.",
      };
    }

    // The row to fill: the most recent live link for this lead. Nothing dedupes
    // unspent tokens, so "most recent unexpired and unrevoked" is the rule — a
    // web-captured lead has exactly one, minted by provisionCapturedLead.
    const nowIso = new Date().toISOString();
    const { data: rows, error: rowError } = await this.client
      .from("cis_documents")
      .select("upload_token, files, statements_received_at, consent_at")
      .eq("lead_id", input.leadId)
      .is("revoked_at", null)
      .gt("token_expires_at", nowIso)
      .order("created_at", { ascending: false })
      .limit(1);
    if (rowError) {
      console.error("[cis] statements row lookup failed", rowError.message);
      return {
        ok: false,
        error: "Could not process your upload. Please try again.",
      };
    }

    let token = rows?.[0]?.upload_token as string | undefined;
    let existingFiles = (rows?.[0]?.files ?? []) as StoredFile[];
    let alreadyReceivedAt = rows?.[0]?.statements_received_at as string | null;
    let alreadyConsentAt = rows?.[0]?.consent_at as string | null;

    // No live link — mint one rather than refusing. The subbie is mid-journey and the
    // row is only ever a container here; nothing is emailed and no session is granted.
    //
    // NO `upload_link_generated` AUDIT ROW, unlike POST /api/admin/cis-documents/link.
    // That route is audited fail-closed because it DISCLOSES the token to a member of
    // staff, and the audit trail is what makes that disclosure accountable. Here the
    // token never leaves the server: it is used to build a storage prefix and to key
    // this update, and nothing in the response or the client payload carries it. There
    // is no disclosure to account for, so there is nothing an audit row would record.
    if (!token) {
      const minted = await this.createUploadLink(input.leadId);
      if (!minted.ok || !minted.token) {
        return {
          ok: false,
          error: "Could not process your upload. Please try again.",
        };
      }
      token = minted.token;
      existingFiles = [];
      alreadyReceivedAt = null;
      alreadyConsentAt = null;
    }

    const result = await this.appendStatementFiles({
      leadId: input.leadId,
      token,
      consentAt: input.consentAt,
      files: input.files,
      existingFiles,
      alreadyReceivedAt,
      alreadyConsentAt,
    });
    if (result.ok) await this.kickoffForToken(token);
    return result;
  }

  /**
   * Accept a files-only CIS batch proved by the UPLOAD TOKEN rather than a session.
   *
   * ⚠️ THE SIBLING ROUTE'S HEADER USED TO SAY THERE WAS "no by-token variant on
   * purpose: the tokenised page already has its own CIS door". That was true while the
   * tokenised page led with the identity-bearing form. It no longer does — identity
   * moved to prepare-return, after payment, where the dashboard path already asks it —
   * so the rationale expired and this is the consistent door, not a second one.
   *
   * ⛔ IT DOES NOT SPEND THE TOKEN. `statements_received_at` is stamped and
   * `submitted_at` is left alone, exactly as the session variant does, so the subbie's
   * own link keeps working and they can come back to it.
   *
   * The lead is resolved SERVER-SIDE from the token and no lead id is accepted from the
   * caller — the same rule that keeps every other token door from becoming a
   * case-enumeration door.
   */
  async recordStatementsByToken(
    input: RecordStatementsByTokenInput,
  ): Promise<RecordStatementsByTokenResult> {
    const validationError = validateStatementsOnly({
      leadId: "token",
      sessionId: "token",
      consent: input.consent,
      consentAt: input.consentAt,
      files: input.files,
    });
    if (validationError) return { ok: false, error: validationError };

    const leadId = await this.findLeadForUnexpiredToken(input.token);
    if (!leadId) {
      return {
        ok: false,
        error: "This link has expired. Ask Quibo for a fresh one.",
      };
    }

    // Keyed on the TOKEN, not on "the most recent live link for this lead" — we were
    // handed the exact row, so there is nothing to choose and nothing to mint.
    const { data: rows, error: rowError } = await this.client
      .from("cis_documents")
      .select("files, statements_received_at, consent_at")
      .eq("upload_token", input.token)
      .limit(1);
    if (rowError) {
      console.error("[cis] statements row lookup failed", rowError.message);
      return {
        ok: false,
        error: "Could not process your upload. Please try again.",
      };
    }

    const written = await this.appendStatementFiles({
      leadId,
      token: input.token,
      consentAt: input.consentAt,
      files: input.files,
      existingFiles: (rows?.[0]?.files ?? []) as StoredFile[],
      alreadyReceivedAt: (rows?.[0]?.statements_received_at ?? null) as
        | string
        | null,
      alreadyConsentAt: (rows?.[0]?.consent_at ?? null) as string | null,
    });
    if (written.ok) await this.kickoffForToken(input.token);
    // The lead id rides back ONLY on success, so a failed write cannot hand a caller
    // an id to act on. See RecordStatementsByTokenResult for why it is returned at all.
    return written.ok ? { ...written, leadId } : written;
  }

  private async kickoffForToken(token: string): Promise<void> {
    const query = this.client
      .from("cis_documents")
      .select("id")
      .eq("upload_token", token) as unknown as {
      maybeSingle?: () => Promise<{
        data: { id?: string } | null;
        error: { message: string } | null;
      }>;
      limit?: (count: number) => Promise<{
        data: { id?: string }[] | null;
        error: { message: string } | null;
      }>;
    };
    const result = query.maybeSingle
      ? await query.maybeSingle()
      : query.limit
        ? await query.limit(1)
        : null;
    if (!result) return;
    const data = Array.isArray(result.data) ? result.data[0] : result.data;
    const error = result.error;
    if (error || !data?.id) {
      console.error("[cis] automatic parse kickoff lookup failed");
      return;
    }
    await kickOffCisStatementPipeline(String(data.id));
  }

  /**
   * Upload the files and append their metadata — the half both files-only doors share.
   *
   * Extracted when the by-token door landed (10 Sep 2026) so the two cannot drift on
   * the parts that are genuinely identical: the storage prefix, the append-not-replace
   * merge, and the stamp-once rules below. What differs between the doors is only how
   * the lead and the token were PROVED, which is why that stays with each caller.
   */
  private async appendStatementFiles(args: {
    leadId: string;
    token: string;
    consentAt: string;
    files: UploadFile[];
    existingFiles: StoredFile[];
    alreadyReceivedAt: string | null;
    alreadyConsentAt: string | null;
  }): Promise<RecordStatementsResult> {
    const { leadId, token } = args;
    // Upload sequentially to bound Worker memory (128MB). upsert:true keeps a retry
    // idempotent per filename, which is why the metadata below dedupes by path.
    const uploaded: StoredFile[] = [];
    for (const file of args.files) {
      const path = `${leadId}/${token}/${sanitizeFilename(file.name)}`;
      const { error: uploadError } = await this.client.storage
        .from(BUCKET)
        .upload(path, file.bytes, { contentType: file.type, upsert: true });
      if (uploadError) {
        // Message only — never a path, never the token.
        console.error("[cis] statement upload failed", uploadError.message);
        return {
          ok: false,
          error: "Couldn't upload one of your files. Please try again.",
        };
      }
      uploaded.push(cisFileMetadata(file, path));
    }

    // APPEND, deduped by path — via the shared mergeStoredFiles, which the
    // identity-bearing submit now uses too. This step can run twice (skip, then come
    // back), and replacing would drop the first batch's metadata while its objects
    // stay in the bucket.
    const stored = mergeStoredFiles(args.existingFiles, uploaded);

    // `statements_received_at` answers "when did documents FIRST arrive", so it is
    // stamped once. `submitted_at` is deliberately untouched: stamping it would claim
    // the token and shut the subbie's own link.
    //
    // `consent_at` is preserved the same way, and that preservation is BEST-EFFORT
    // against one caller: `save_cis_documents_pii` (the identity-bearing submit's RPC,
    // supabase/migrations/20260828110000_…) sets `consent_at = now()` unconditionally,
    // so completing the tokenised form after this step overwrites the earlier
    // timestamp. Deliberately not fixed here: changing the RPC means a second migration
    // in this branch carrying this repo's SECURITY DEFINER grant trap, and the identity
    // form has its OWN consent checkbox — so a valid consent record for the same
    // processing still exists afterwards. What is lost is the earlier timestamp, not the
    // evidence of consent.
    //
    // KNOWN LIMIT: the read (`existingFiles` above) and this write are not atomic, same
    // shape as runCategorize's already-attempted race (see .claude/rules/document-intake.md).
    // Two concurrent calls for the same lead can both read the same `existingFiles`, both
    // append locally, and whichever `.update()` lands last silently drops the OTHER
    // call's metadata ENTRY from this array. The FILE itself is not lost — the object is
    // already in the bucket by the time this write runs. But the CONSEQUENCE is worse
    // than "a missing row in an admin list": lib/admin/files.ts does enumerate by prefix,
    // so the lead-detail file links survive, while `getCisParseTarget`
    // (lib/cis-documents/parse-target.ts) PREFERS this jsonb array whenever it is
    // non-empty and only falls back to the bucket listing when it is EMPTY — so a lost
    // entry hides that document from the parse route and the admin ParseRunner. Closing
    // this properly needs a SECURITY DEFINER RPC that appends server-side (atomic
    // read-modify-write in Postgres) plus a migration, which carries the grant trap
    // documented in .claude/rules/migrations.md (a DEFINER function is reachable by
    // anon/authenticated unless explicitly revoked). Ruled against changing the write
    // mechanism in this branch — recorded as a known limit rather than fixed here. The
    // DETERMINISTIC version of this, where the identity-bearing submit replaced the
    // whole array, IS fixed: see mergeStoredFiles.
    const { error: updateError } = await this.client
      .from("cis_documents")
      .update({
        files: stored,
        statements_received_at: args.alreadyReceivedAt ?? args.consentAt,
        consent_at: args.alreadyConsentAt ?? args.consentAt,
      })
      .eq("upload_token", token);
    if (updateError) {
      console.error("[cis] statements not recorded", updateError.message);
      return {
        ok: false,
        error: "Could not process your upload. Please try again.",
      };
    }

    return { ok: true };
  }
}

/**
 * Return the active CIS document store for the current environment (server-side only).
 * Supabase when configured; the in-memory stub otherwise (so local dev and tests work
 * with no database).
 */
export function getCisDocumentStore(): CisDocumentStore {
  const client = getServiceSupabase();
  return client ? new SupabaseCisDocumentStore(client) : memoryCisDocumentStore;
}
