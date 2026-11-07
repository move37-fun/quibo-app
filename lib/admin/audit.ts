/**
 * Admin action audit trail (server-only): the single writer for admin_audit_log.
 *
 * Every staff action that mutates state, sends something to a customer, or discloses a
 * private file goes through logAdminAction(). Ordinary reads are not logged — the record
 * views are the whole product, so logging them would drown the trail in noise.
 *
 * Bulk extraction is the exception: `table_exported` records a CSV download, because
 * taking every lead's contact details out of the system as a file is a disclosure event,
 * not browsing. Its row count is client-reported and unverifiable by design — see
 * lib/admin/export-audit.ts for why, and treat it as indicative rather than exact.
 *
 * ---------------------------------------------------------------------------
 * CONTRACT: this function NEVER throws, and NEVER rejects.
 * ---------------------------------------------------------------------------
 * It returns true when the row was written and false otherwise, and each caller decides
 * what false means. Two routes treat it as fatal, both because they hand back a
 * credential: POST /api/admin/file-url withholds the signed URL rather than disclose a
 * customer's document untraced, and POST /api/admin/login-link withholds the sign-in
 * link rather than mint an untraced route into someone's account. Everywhere else the
 * underlying action is the admin's intent and a logging blip must not undo it.
 *
 * That is also why this uses the NULLABLE getServiceSupabase() rather than the throwing
 * getAdminSupabase() from lib/admin/data.ts: an unconfigured environment must degrade to
 * "not logged", not turn a working mutation into a 500. It matters concretely for
 * /auth/signout, which serves non-admins and has no dashboard-flag check at all.
 */

import "server-only";
import type { Profile } from "@/lib/admin/session";
import { getServiceSupabase } from "@/lib/supabase/server";

/**
 * What was done. Mirrored by the `action` column comment, most recently restated in
 * supabase/migrations/20261002120000_remove_lead_status.sql — deliberately NOT a
 * CHECK constraint there, because a vocabulary drift would take fail-closed file access
 * down. Keep the two in step when adding an action: extend the vocabulary by re-commenting
 * the column from a NEW migration, since an applied one will not run again.
 */
export type AuditAction =
  | "bank_prompt_recovered"
  | "bank_source_validation_resumed"
  | "statement_processing_hold_resolved"
  | "ai_category_retry_approved"
  | "file_opened"
  | "message_sent"
  | "admin_invited"
  | "admin_role_changed"
  | "profile_updated"
  | "journey_video_updated"
  | "offer_hero_video_updated"
  | "lead_owner_changed"
  | "lead_note_added"
  | "table_exported"
  | "signed_in"
  | "signed_out"
  // An admin minted an out-of-band sign-in link for a staff profile. Recorded because it
  // is a second way into someone's account that bypasses their inbox entirely.
  | "login_link_generated"
  // An admin minted a tokenised upload link for a lead. Recorded because it is a
  // 14-day capability to submit that subbie's UTR, NI number and identity documents —
  // the same reason login_link_generated is here: a credential was created.
  // SCOPE WIDENED (12 Aug 2026): the same link now also accepts BANK STATEMENTS, via
  // POST /api/bank-statements/submit-by-token. That half is repeatable rather than
  // single-use, so a leaked link can file batches against the lead until it expires —
  // which is what this row, and the TTL, are the controls for.
  | "upload_link_generated"
  | "ad_payment_link_generated"
  // A customer's bank statement was transmitted to Anthropic for transcription.
  // Recorded because it is the moment financial data leaves this system for a
  // third-party processor — a larger event than a staff member reading the file,
  // which is already covered by file_opened. Written BEFORE the transmission and
  // fail-closed: see the route header for why the order inverts file-url's.
  | "statements_parsed"
  /**
   * The moment a customer's transaction NARRATIVES leave this system for a
   * third-party model to classify. A separate action from statements_parsed
   * because it is a separate disclosure with its own gate — enabling one must
   * never imply the other.
   */
  | "categorise_proposed"
  /**
   * An admin marked a customer's message as needing no reply (or undid that). Recorded
   * because it is a judgement about a real person that makes them disappear from the
   * queue: without this row, a thread that was dismissed and one that was answered look
   * the same afterwards. `outcome` is always "success" — the refusals here are a bad
   * request or a failed write, not a guard denying a permitted action.
   */
  | "thread_handled"
  /**
   * An admin cleared a CUSTOMER's MFA factor. Recorded because it is an MFA
   * BYPASS: afterwards an emailed magic link on its own re-opens that person's
   * claim. Same class of event as login_link_generated — a way in was created —
   * which is why that route is fail-closed on this row.
   *
   * It exists at all because Supabase issues no recovery codes and customer
   * sign-in is magic-link only, so a lost authenticator has no self-service
   * route back. Confirming the caller really is the account holder is a HUMAN
   * step; this row records which admin vouched for it, which is what makes that
   * judgement auditable rather than invisible.
   */
  | "customer_mfa_unenrolled"
  /**
   * An admin revoked every live upload link for a lead (POST
   * /api/admin/cis-documents/revoke). The counterpart to `upload_link_generated`:
   * it withdraws the same capability that action created. Unlike every other
   * fail-closed disclosure here, THIS route is deliberately NOT fail-closed on
   * this row — see the route header for why withholding a revocation would be
   * the harm, not the safeguard.
   */
  | "upload_link_revoked"
  /**
   * Historical category correction, retained for existing audit records.
   * Statement review is now view-only and the category-override route is removed.
   * Existing provenance stays readable; these events amended proposals, never claims.
   */
  | "categorise_overridden"
  /**
   * An admin recorded or restored a lead's WhatsApp permission (PATCH
   * /api/admin/leads/[id]/whatsapp-opt-in). Recorded because it is a decision about a
   * real person's consent taken on their behalf: afterwards either we are messaging
   * someone whose row said no, or we have stopped messaging someone who never asked us
   * to. Neither should be attributable to nobody.
   *
   * The CUSTOMER-initiated half of the same change — replying STOP or START, handled in
   * app/api/twilio/incoming — is deliberately NOT logged here. This table is the admin
   * action trail, and a row whose actor is a customer would make "who did this"
   * ambiguous for every reader. Both halves land in public.whatsapp_consent_events,
   * which is the consent history proper and carries `source` to tell them apart.
   */
  | "whatsapp_opt_in_changed"
  | "ai_test_case_created"
  | "ai_test_documents_uploaded"
  | "ai_test_run_started"
  | "ai_corpus_runner_action"
  | "ai_prompt_draft_saved"
  | "ai_prompt_published"
  /** One-time staging repair that repinned a reviewed bank prompt for one existing batch. */
  | "bank_prompt_staging_repin"
  /** Historical supplement; corrected by the action below because its actor columns were inaccurate. */
  | "bank_prompt_staging_repin_attribution"
  /** Append-only correction naming the linked-CLI executor and authorizing user. */
  | "bank_prompt_staging_repin_attribution_correction"
  | "ai_test_case_deleted"
  | "document_schema_cutover_verified";

/** What kind of thing was acted on. Mirrors the `subject_type` column comment. */
export type AuditSubjectType =
  | "lead"
  | "file"
  | "message"
  | "profile"
  | "session"
  // A whole record view rather than one row — the subject of a CSV export, whose
  // subject_id is the table name and whose lead_id is null (it spans many leads).
  | "table";

/**
 * success = it happened; denied = a guard refused it (24h WhatsApp window,
 * self-demotion, last-admin lockout); failed = attempted but errored.
 */
export type AuditOutcome = "success" | "denied" | "failed";

/**
 * The denormalised `actor_email` label written for an automatic run — never a real
 * profile. `actor_id` stays null for one of these rows, same as a genuinely
 * unresolved actor; this string is what tells the two apart on /admin/audit, which
 * reads actor_email as its display fallback.
 */
export const SYSTEM_ACTOR_EMAIL = "system:auto-pipeline";

/**
 * Fields shared by both actor shapes below — split out so the discriminated union
 * only has to repeat the two fields that actually vary.
 */
interface AuditEntryBase {
  action: AuditAction;
  subjectType?: AuditSubjectType;
  subjectId?: string | null;
  /** The lead concerned, when there is one. Must be a uuid — guard with isUuid first. */
  leadId?: string | null;
  /** Defaults to "success". */
  outcome?: AuditOutcome;
  /**
   * Small action-specific detail. PII rule: never a message body or note text — both
   * already live in their own table, and copying them here doubles the PII surface.
   * See sendAuditMetadata in lib/admin/audit-fields.ts.
   *
   * Credential rule, the same idea one step further: never a token, signed URL, or
   * sign-in link. Those are bearer secrets, and a trail that stores them becomes a way in
   * rather than a record of one. The subject is already identified by subject_id.
   */
  metadata?: Record<string, unknown>;
}

/**
 * A DISCRIMINATED UNION on `actor`/`systemActor`, not two independently-optional
 * fields. The doc comments used to say "`actor` must stay `null` alongside
 * `systemActor: true`" as a rule for callers to remember, and nothing enforced it —
 * so a caller could pass a real `Profile` AND `systemActor: true`, which would write
 * `actor_id` for a real human under `actor_email: SYSTEM_ACTOR_EMAIL`, attributing
 * their action to the automatic pipeline in the compliance trail. Making the
 * combination unrepresentable (rather than merely documented) is the fix: either a
 * real actor with no system flag, or no actor with an optional system flag.
 *
 * Exported (not inlined into `AuditEntry`) so `lib/bank-statements/pipeline.ts`'s
 * `ParseFileInput`/`CategorizeInput` — which exist specifically to be relayed
 * straight through to `logAdminAction`, per their own doc comments — share this
 * exact invariant instead of re-declaring `actor`/`systemActor` as two
 * independently-optional fields, which would let the forbidden combination back in
 * one call away from this file.
 */
export type AuditActor =
  | {
      /** The acting admin. Present whenever this was a human-attributed action. */
      actor: Profile;
      systemActor?: never;
    }
  | {
      /**
       * Null in TWO cases, which the row must not conflate: identity couldn't be
       * resolved, or there was no human at all — a deliberate automatic run,
       * which pairs this null with `systemActor: true` and is the only thing
       * that tells the two apart on /admin/audit.
       */
      actor: null;
      /**
       * Set by an automatic (no-operator) run to record it against the named
       * system actor rather than as a bare null. Deliberately NOT a `Profile` —
       * there is no such profile, and minting a fake one (with `Profile.id`
       * typed `string`) could not even express the null `actor_id` the column
       * needs. The flag is what changes `actor_email` from "identity couldn't
       * be resolved" to "this really was the pipeline".
       */
      systemActor?: true;
    };

export type AuditEntry = AuditEntryBase & AuditActor;

/**
 * Append one row to the trail. Returns whether it was recorded.
 *
 * The actor's email is denormalised alongside the id so the trail stays attributable
 * after the profile is deleted (profiles cascades from auth.users, and the column has
 * no FK precisely so history can't be nulled out from under us).
 */
export async function logAdminAction(entry: AuditEntry): Promise<boolean> {
  try {
    const svc = getServiceSupabase();
    if (!svc) {
      console.error("[audit] Supabase not configured; action not recorded", {
        action: entry.action,
      });
      return false;
    }

    const { error } = await svc.from("admin_audit_log").insert({
      // actor_id stays null for a system run too — there is no profile row for it,
      // and the column has no FK to satisfy anyway. Only actor_email changes: a
      // bare `null` already means "identity couldn't be resolved", so a system run
      // would otherwise be indistinguishable from a broken one.
      actor_id: entry.actor?.id ?? null,
      actor_email: entry.systemActor
        ? SYSTEM_ACTOR_EMAIL
        : (entry.actor?.email ?? null),
      action: entry.action,
      subject_type: entry.subjectType ?? null,
      subject_id: entry.subjectId ?? null,
      lead_id: entry.leadId ?? null,
      outcome: entry.outcome ?? "success",
      metadata: entry.metadata ?? null,
    });

    if (error) {
      console.error("[audit] insert failed", entry.action, error.message);
      return false;
    }
    return true;
  } catch (err) {
    // Belt and braces: the contract is "never throws", so an unexpected failure
    // (network, malformed metadata) must still come back as a plain false.
    console.error("[audit] unexpected failure", entry.action, err);
    return false;
  }
}

/** Resolution RPC verifies this exact row before issuing a one-use send permit. */
export async function logAdminActionWithId(
  entry: AuditEntry,
): Promise<string | null> {
  try {
    const svc = getServiceSupabase();
    if (!svc) return null;
    const { data, error } = await svc
      .from("admin_audit_log")
      .insert({
        actor_id: entry.actor?.id ?? null,
        actor_email: entry.actor?.email ?? null,
        action: entry.action,
        subject_type: entry.subjectType ?? null,
        subject_id: entry.subjectId ?? null,
        lead_id: entry.leadId ?? null,
        outcome: entry.outcome ?? "success",
        metadata: entry.metadata ?? null,
      })
      .select("id")
      .single();
    return error || !data ? null : data.id;
  } catch {
    return null;
  }
}
