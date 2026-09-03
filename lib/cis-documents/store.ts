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
import { UPLOAD_TOKEN_TTL_HOURS } from "@/config/uploads";
import {
  isNonEmptyText,
  isValidDob,
  isValidNino,
  isValidPostcode,
  isValidUkPhone,
  isValidUtr,
  normaliseNino,
  normalisePostcode,
  sanitiseFilename,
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
    name: sanitiseFilename(file.name),
    type: file.type,
    size: file.size,
    path,
  };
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

export interface CisDocumentStore {
  /** Mint a single-use, expiring upload link for an existing lead. */
  createUploadLink(leadId: string): Promise<CreateLinkResult>;
  /** Classify a token for the upload page (valid / not found / expired / used). */
  resolveToken(token: string): Promise<ResolveTokenResult>;
  /** Accept a completed submission: validate, upload files, encrypt + claim the token. */
  submitCisDocuments(input: SubmitInput): Promise<SubmitResult>;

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
   * Revoke every live upload link for a lead. Idempotent: revoking twice is not an
   * error, and already-revoked rows keep their original `revoked_at`.
   *
   * Scoped to the LEAD, not to one token, because nothing dedupes unspent tokens —
   * a lead can hold several live links, and revoking one while leaving the rest
   * open would give false assurance.
   */
  revokeUploadLink(leadId: string): Promise<{ ok: boolean; revoked: number }>;
}

/** Friendly, non-revealing message for any invalid/expired/used token on submit. */
const INVALID_TOKEN_MESSAGE =
  "This link has already been used or has expired. Ask Quibo for a fresh one.";

/** Server-side shape validation shared by both implementations (never trusts the client). */
function validateSubmission(input: SubmitInput): string | null {
  if (!isValidUtr(input.utr))
    return "That UTR doesn't look right — it should be 10 digits.";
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

/**
 * In-memory stub. Persists only for the lifetime of the runtime instance — fine for
 * local dev and wiring up the UI; encryption and storage are unavailable here, so it
 * logs and no-ops. NEVER logs UTR / NI / file contents, even in dev.
 */
export class MemoryCisDocumentStore implements CisDocumentStore {
  // token -> { used, revoked, leadId } so resolveToken/submit behave during a dev session.
  // leadId is held so findLeadForUnexpiredToken can answer without a database.
  private tokens = new Map<
    string,
    { used: boolean; revoked: boolean; leadId: string }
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
        name: sanitiseFilename(f.name),
        size: f.size,
      })),
    });
    return { ok: true };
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
    const { data: row, error: lookupError } = await this.client
      .from("cis_documents")
      .select("lead_id, token_expires_at, submitted_at, revoked_at")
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
    const stored: ReturnType<typeof cisFileMetadata>[] = [];
    for (const file of input.files) {
      const path = `${row.lead_id}/${input.token}/${sanitiseFilename(file.name)}`;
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
    const { error: filesError } = await this.client
      .from("cis_documents")
      .update({ files: stored })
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
        p_ni: normaliseNino(input.ni),
        p_full_name: input.fullName.trim(),
        p_date_of_birth: input.dateOfBirth.trim(),
        p_address: input.address.trim(),
        p_postcode: normalisePostcode(input.postcode),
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
