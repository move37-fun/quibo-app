/**
 * Everywhere a lead's data lives, and what must happen to it on an erasure
 * request. PURE — a declaration, not a deletion. Nothing here deletes anything.
 *
 * WHY A MAP RATHER THAN A DELETE STATEMENT. app/privacy/page.tsx promises data
 * deletion; no mechanism exists. The obvious implementation — delete the `leads`
 * row and let the cascades run — REPORTS SUCCESS WHILE LEAVING DATA BEHIND,
 * verified against the live schema on 2026-08-13:
 *
 *   - five tables cascade and are genuinely removed;
 *   - three are ON DELETE SET NULL, so the rows SURVIVE, orphaned but intact —
 *     including `whatsapp_messages`, which holds free-text message bodies;
 *   - five more carry `lead_id` with NO foreign key at all, so nothing touches
 *     them — including `document_parse_attempts`, the full parsed transaction set and
 *     the most sensitive derived data we hold;
 *   - Storage objects are referenced BY PATH ONLY, so no row delete ever
 *     removes an uploaded bank statement or CIS document. The files remain.
 *
 * And the opposite error is just as real: `admin_audit_log` and `payments` MUST
 * survive. An audit trail that deletes itself proves nothing, and payments are
 * our own statutory accounting records. A job that "tidies up" those has
 * destroyed evidence rather than honoured a right — Art. 17(3)(b)/(e) is the
 * exemption that reconciles erasure with the six-year retention position in
 * docs/pii-retention-recommendation.md.
 *
 * So this file is the reviewable statement of what SHOULD happen, kept separate
 * from any code that acts on it. Getting the policy wrong deletes either too
 * much or too little, and both are irreversible.
 */

/** What has to happen to one store of lead data when erasure is requested. */
export type ErasureDisposition =
  /**
   * Removed automatically by `delete from leads` — the FK is ON DELETE CASCADE.
   * Listed anyway: "it cascades" is a fact about today's schema, and a future
   * migration that drops the FK would silently move it to `orphaned`.
   */
  | "cascade"
  /**
   * The FK is ON DELETE SET NULL, so the row SURVIVES with `lead_id` nulled.
   * Must be deleted explicitly, or deliberately kept — see `retain`.
   */
  | "orphaned"
  /** No cascading deletion (no FK or a restrictive FK). Must be deleted explicitly. */
  | "explicit"
  /**
   * MUST NOT be deleted. Kept under Art. 17(3)(b)/(e) — a legal obligation or
   * the establishment/defence of legal claims. Every entry states its reason.
   */
  | "retain";

export interface ErasureTarget {
  /** Table name, or the Storage bucket for `kind: "storage"`. */
  name: string;
  kind: "table" | "storage";
  /** The column carrying the lead reference, or how the objects are found. */
  linkedBy: string;
  disposition: ErasureDisposition;
  /** Why this disposition — the load-bearing half of the entry. */
  why: string;
}

/**
 * The complete map. Verified against the live schema 2026-08-13; a table added
 * without an entry here is invisible to erasure, which is the failure mode this
 * list exists to prevent — `erasure-map.test.ts` asserts the set is complete
 * against a checked-in inventory rather than trusting anyone to remember.
 */
export const ERASURE_TARGETS: readonly ErasureTarget[] = [
  {
    name: "return_scope_answers",
    kind: "table",
    linkedBy: "lead_id and authorization_id (restrictive FKs)",
    disposition: "explicit",
    why: "Append-only post-payment answer evidence. Review retention and use an approved evidence-erasure procedure; deleting a lead must not silently remove its recorded history.",
  },
  {
    name: "contact_enquiries",
    kind: "table",
    linkedBy: "lead_id (SET NULL), plus email for older enquiries",
    disposition: "orphaned",
    why: "Support messages and their document manifests survive lead deletion. Remove eligible enquiries by case and email, and delete their private objects separately.",
  },
  {
    name: "contact-documents",
    kind: "storage",
    linkedBy:
      "case object prefix {lead_id}/, or enquiry attachments matched by email",
    disposition: "explicit",
    why: "Supporting tax documents uploaded with a contact enquiry. No row deletion removes these private objects.",
  },
  {
    name: "payment_receipts",
    kind: "table",
    linkedBy: "payment_id (FK to retained payments)",
    disposition: "explicit",
    why: "Remove or revoke durable PDF download capabilities during erasure. Retaining accounting payment rows must not preserve bearer access to an erased return.",
  },
  {
    name: "ai_test_runs",
    kind: "table",
    linkedBy: "test_lead_id (restrictive FK)",
    disposition: "explicit",
    why: "Saved private test manifests, request snapshots and errors remain until scoped admin deletion; purge run evidence before removing the test case.",
  },
  {
    name: "ai_prompt_versions",
    kind: "table",
    linkedBy: "publication_evidence run IDs and hashes",
    disposition: "retain",
    why: "Immutable instructions and content-free publication facts survive test deletion; the scoped purge appends deleted-run tombstones without retaining document paths or examples.",
  },
  {
    name: "document_pipeline_steps",
    kind: "table",
    linkedBy: "lead_id and batch_id (restrictive FK)",
    disposition: "explicit",
    why: "Processing history carries private file paths and failure details; remove through a deliberately scoped erasure path before canonical batches.",
  },
  {
    name: "document_pipeline_queue",
    kind: "table",
    linkedBy: "batch_id (restrictive FK)",
    disposition: "explicit",
    why: "Pending processing state belongs to a canonical batch; remove it before deleting that batch so no work resumes on an erased case.",
  },
  {
    name: "document_parse_retries",
    kind: "table",
    linkedBy: "document_id and batch_id (restrictive FKs)",
    disposition: "explicit",
    why: "Retry budgets belong to canonical documents and batches and must be removed before those file identities are erased.",
  },
  {
    name: "document_fingerprints",
    kind: "table",
    linkedBy: "lead_id (CASCADE)",
    disposition: "cascade",
    why: "Duplicate evidence includes private storage paths and filenames; its lead FK removes those rows while Storage copies require separate cleanup.",
  },
  {
    name: "statement_accounts",
    kind: "table",
    linkedBy: "lead_id (CASCADE)",
    disposition: "cascade",
    why: "Case-owned account labels and stable IDs are deleted by the lead cascade after canonical batch account references are removed.",
  },
  {
    name: "prepared_return_rendering_profiles",
    kind: "table",
    linkedBy: "lead_id (no FK)",
    disposition: "explicit",
    why: "Purchased rendering identities survive temporary PDF cleanup; erase explicitly with eligible lead data, separately from retained payment evidence.",
  },
  // Canonical stores are restrictive: erase children before parents, separately from files.
  {
    name: "documents",
    kind: "table",
    linkedBy: "lead_id (restrictive FK)",
    disposition: "explicit",
    why: "Private file identity and metadata. Delete parse evidence and receipt references first; Storage objects need separate deletion.",
  },
  {
    name: "document_batches",
    kind: "table",
    linkedBy: "lead_id (restrictive FK)",
    disposition: "explicit",
    why: "Receipt, consent and account metadata. Remove associated file references before deleting the batch.",
  },
  {
    name: "return_revision_sources",
    kind: "table",
    linkedBy: "lead_id (restrictive FK)",
    disposition: "explicit",
    why: "Derived source-version counter. Delete it after document/proposal sources, whose triggers can recreate it, before deleting an eligible lead. Purchased revision and payment evidence has its own retention rules.",
  },
  {
    name: "upload_links",
    kind: "table",
    linkedBy: "lead_id (restrictive FK)",
    disposition: "explicit",
    why: "Upload credentials and encrypted personal details. Revoke credentials and remove receipt references before eligible erasure.",
  },
  {
    name: "document_parse_attempts",
    kind: "table",
    linkedBy: "lead_id (no FK)",
    disposition: "explicit",
    why: "Full transcribed statements and model evidence. Append-only, so erasure requires a deliberate trigger bypass or reviewed retention policy.",
  },

  // ---- Removed by the cascade -------------------------------------------
  {
    name: "cis_review_confirmations",
    kind: "table",
    linkedBy: "lead_id (no FK)",
    disposition: "explicit",
    why: "Customer confirmation of CIS-derived tax inputs and expense claims; delete with the lead and its parsed CIS evidence.",
  },
  {
    name: "return_declarations",
    kind: "table",
    linkedBy: "lead_id",
    disposition: "cascade",
    why: "Evidence the subbie confirmed the four statements. Cascades today; note it is also evidence, so a retention review may move it to `retain`.",
  },
  {
    name: "lead_notes",
    kind: "table",
    linkedBy: "lead_id",
    disposition: "cascade",
    why: "Free-text staff notes about a named person.",
  },
  {
    name: "bank_feed_connections",
    kind: "table",
    linkedBy: "lead_id",
    disposition: "cascade",
    why: "Open Banking session metadata. Holds no token by design.",
  },

  // ---- Survive the cascade, orphaned ------------------------------------
  {
    name: "whatsapp_messages",
    kind: "table",
    linkedBy: "lead_id (SET NULL)",
    disposition: "orphaned",
    why: "FREE-TEXT MESSAGE BODIES and document metadata survive intact with lead_id nulled. Deleting the lead alone leaves a readable conversation with a real person behind. Must be deleted explicitly, matched on the customer's E.164 number.",
  },
  {
    name: "events",
    kind: "table",
    linkedBy: "lead_id (SET NULL)",
    disposition: "orphaned",
    why: "Rows survive with lead_id nulled. TWO KINDS NOW LIVE HERE, and only one is analytics. Browser telemetry (calc_done, page_view, lead_captured) carries trade/town and calculator figures, never identity. Since 2026-09-15 the table ALSO carries `station_viewed` rows written server-side by lib/events/station-visit.ts: per-lead journey progress, no consent gate and no browser session, identified only by lead_id. Nulling that FK removes the only identity on them, so nulling arguably anonymises both kinds, but that is a judgement to record rather than assume.",
  },

  // ---- No foreign key: nothing touches these -----------------------------
  {
    name: "auth.users",
    kind: "table",
    linkedBy: "email (no FK: matched, not referenced)",
    disposition: "explicit",
    why: "BOTH capture paths pre-create this account: the Facebook lead-form automation at intake, and, since 2026-09-07, web capture through the calculator (app/api/leads → lib/leads/provision.ts). So it exists for effectively every lead, including the majority who never sign in or engage further. Nothing in the schema references it from `leads`, so deleting the lead row leaves the account live. Must be removed explicitly via auth.admin.deleteUser, which also revokes any session. ⚠️ KNOWN RESIDUE ON THE FACEBOOK PATH ONLY, DOCUMENTED RATHER THAN FIXED: createCustomerAccount runs BEFORE the lead insert there (lib/lead-form/intake.ts), so a save failure leaves an auth.users row with NO leads row at all. This entry matches on email, so an erasure request that starts from a lead cannot find it. There is nothing to start from. The web path deliberately runs provisioning AFTER a successful insert and so cannot produce that residue. Such a row holds only the email and the name from the form, and the erasure mechanism (still unbuilt: docs/consent-withdrawal.md) will have to sweep auth.users by email independently of `leads` rather than deriving the address from one.",
  },
  {
    name: "ai_review_labels",
    kind: "table",
    linkedBy: "lead_id (no FK)",
    disposition: "explicit",
    why: "Verified corrections can repeat transcribed financial values and source locations; lead deletion does not reach these append-only annotations.",
  },
  {
    name: "customer_document_removals",
    kind: "table",
    linkedBy: "lead_id (no FK)",
    disposition: "explicit",
    why: "Customer document-correction history includes private Storage paths and survives deletion of the lead unless erased explicitly.",
  },
  {
    name: "categorize_proposals",
    kind: "table",
    linkedBy: "lead_id (no FK)",
    disposition: "explicit",
    why: "Merchant narratives and proposed categories, derived from their statements.",
  },
  {
    name: "question_submissions",
    kind: "table",
    linkedBy: "lead_id (no FK)",
    disposition: "explicit",
    why: "Append-only JSON history of capture answers, tax and expense answers, vehicle choices and transaction decisions. Payment line keys may contain clear merchant narratives and amounts. Erasure requires an explicit trigger-bypass procedure.",
  },
  {
    name: "statement_file_decisions",
    kind: "table",
    linkedBy: "lead_id (no FK)",
    disposition: "explicit",
    why: "Records which uploaded financial documents the customer chose to hold outside the claim. It includes the private storage path and is append-only.",
  },
  {
    name: "statement_review_completions",
    kind: "table",
    linkedBy: "lead_id (no FK)",
    disposition: "explicit",
    why: "Marks a completed document review, including cases where every failed file was held and no proposal exists.",
  },
  {
    name: "return_authorizations",
    kind: "table",
    linkedBy: "lead_id (no FK)",
    disposition: "explicit",
    why: "Snapshotted return figures. Append-only, so erasure needs the trigger bypassed or the policy revisited. This is a design decision, not a detail.",
  },
  {
    name: "prepared_return_artifacts",
    kind: "table",
    linkedBy: "lead_id (no FK)",
    disposition: "explicit",
    why: "Metadata for short-lived filled PDFs. The private Storage object needs a separate removal call.",
  },
  {
    name: "filing_drafts",
    kind: "table",
    linkedBy: "lead_id (no FK)",
    disposition: "explicit",
    why: "Short-lived identity and optional repayment details entered before payment; remove the row for an eligible erasure request.",
  },
  {
    name: "tr2_refusals",
    kind: "table",
    linkedBy: "lead_id (no FK)",
    disposition: "explicit",
    why: "Retired refusal records remain only until the deployed writer has stopped and the reviewed contraction removes this table. Before that, remove eligible lead references explicitly.",
  },

  // ---- Files: referenced by path, never removed by any row delete --------
  {
    name: "cis-statements",
    kind: "storage",
    linkedBy: "object path prefix {lead_id}/",
    disposition: "explicit",
    why: "THE UPLOADED DOCUMENTS THEMSELVES. No row delete removes them; the images remain until a Storage call removes them.",
  },
  {
    name: "bank-statements",
    kind: "storage",
    linkedBy: "object path prefix {lead_id}/",
    disposition: "explicit",
    why: "As above: the subbie's actual bank statements.",
  },
  {
    name: "whatsapp-documents",
    kind: "storage",
    linkedBy:
      "whatsapp_messages.media_storage_path, resolving messages by lead_id or customer E.164 number before deleting them",
    disposition: "explicit",
    why: "Private documents sent in WhatsApp remain in Storage after their message or lead row is deleted. Remove the objects separately during eligible erasure.",
  },
  {
    name: "prepared-returns",
    kind: "storage",
    linkedBy: "object path prefix {lead_id}/",
    disposition: "explicit",
    why: "New return PDFs leave UTR/NI blank; legacy PDFs may contain identity and repayment details. Expiry cleanup and erasure must remove the Storage object itself.",
  },

  // ---- Must be retained --------------------------------------------------
  {
    name: "whatsapp_consent_events",
    kind: "table",
    linkedBy: "lead_id (no FK) + contact_e164",
    disposition: "retain",
    why: "RETAIN, and this is the entry whose reasoning inverts. It is the SUPPRESSION RECORD: deleting it would forget that this person replied STOP, so the next cohort import would message them again. The erasure itself would cause the breach it was meant to honour. Kept under Art. 17(3)(b), the same footing as admin_audit_log. Holds a phone number and no other identity data, which is the minimum needed to keep honouring the refusal, and lib/whatsapp/opt-in-lookup.ts reads it by number precisely so a STOP still binds when no lead row survives.",
  },
  {
    name: "admin_audit_log",
    kind: "table",
    linkedBy: "lead_id (no FK)",
    disposition: "retain",
    why: "RETAIN. An audit trail that deletes itself proves nothing, and this one records staff access to a customer's data, precisely what a complaint would ask about. Holds no PII beyond a lead reference.",
  },
  {
    name: "payments",
    kind: "table",
    linkedBy: "lead_id (SET NULL), profile_id (SET NULL)",
    disposition: "retain",
    why: "RETAIN. Our own statutory accounting records, and Stripe id references rather than card data. Art. 17(3)(b): a legal obligation.",
  },
  {
    name: "leads",
    kind: "table",
    linkedBy: "id",
    disposition: "explicit",
    why: "The row itself: name, email, phone, consent evidence. Deleted LAST, because every cascade above hangs off it and the explicit deletes need its id.",
  },
] as const;

/** Targets a real erasure has to act on itself — nothing removes these for us. */
export function targetsNeedingExplicitDeletion(): readonly ErasureTarget[] {
  return ERASURE_TARGETS.filter(
    (t) => t.disposition === "explicit" || t.disposition === "orphaned",
  );
}

/** Targets that must survive an erasure, with the reason each is exempt. */
export function retainedTargets(): readonly ErasureTarget[] {
  return ERASURE_TARGETS.filter((t) => t.disposition === "retain");
}
