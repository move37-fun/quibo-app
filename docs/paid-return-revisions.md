# Paid return revisions

A successful purchase includes revisions for the same supported tax year. Starting a revision creates one active draft. Editing that draft leaves the original authorisation and all published versions unchanged. Publishing requires four fresh declarations bound to the displayed figure digest, the current source version and all applicable second-check acknowledgements. Publication prepares the PDF before committing the immutable revision; it never calls Stripe.

## Rollout

Apply `20261008130000_return_calculation_breakdown.sql` and `20261008160000_paid_return_revisions.sql` before enabling `RETURN_REVISIONS_ENABLED=true`. The revision flag defaults closed. Existing paper-post, taxonomy, stepped-token or customer-dashboard gates still apply to their respective doors. Do not enable the token journey in production as part of this change.

The migration adds immutable purchases and published revisions, one active draft per purchase, figure-bound revision declarations, draft ownership on answer submissions, and a source counter. Service-role access only: RLS has no browser policies and revision RPCs revoke public, anonymous and authenticated execution. Published revisions and purchases cannot be updated or deleted.

A new initial payment binds its exact authorisation before charging. A legacy successful payment can bootstrap only from one unambiguous original (or identical snapshots with the same artifact). Ambiguous legacy bindings refuse amendments while preserving the original download. Never select the latest live answers to repair a historical purchase.

## Customer flow

Both the private link and verified customer session offer **Amend my answers**. Ask whether the return has been filed. A filed return requires an explicit acknowledgement of the linked [HMRC correction guidance](https://www.gov.uk/self-assessment-tax-returns/corrections). Quibo does not amend anything with HMRC; the customer follows the applicable process and deadlines. Filed PDFs carry correction instructions; unfiled revised PDFs carry initial filing instructions. Personal identifiers remain blank for handwritten completion.

The Questions step is read-only until an owned active draft is selected. Every answer and disposition write carries that draft ID; database guards reject delayed writes after publication. An answer, CIS confirmation, document or tax-context change invalidates prior revision consent. The server independently reloads figures before declaration and publication.

## Retention and recovery

The version history retains the original and every published financial snapshot, calculation explanation, declaration, filing context and PDF binding. A lost publication response can be retried without creating another version. An expired PDF is regenerated from that version's frozen snapshot and instructions, never current answers. Prepared artifact storage keeps the existing 30-day lifetime; permanent version records permit recovery. `config/return-template-archive.ts` retains the signed-off 2025/26 asset paths independently of the creation-year gate. Archive ownership still checks the private token or verified session/MFA. Advancing the creation year must not remove these assets or overwrite their signed-off layout/financial mapping. Archived downloads omit unpurchased SA110 pages even if a later release enables them. New amendments remain subject to the current calculation-year gate; archived years show a clear read-only notice. Failed staging leaves the draft and original intact. Revision outages keep original downloads available.

## Verification and environment boundary

The additive migration was validated with isolated PostgreSQL constraint tests and applied to **quibo-test only**. Its test migration history uses the repository version `20261008160000`. Browser tests cover fresh consent, double clicks, lost responses, original byte preservation, filed guidance and mobile overflow. Server tests cover stale sources, foreign ownership, second checks, session/MFA gates and frozen artifact recovery.

Production migration and flag rollout remain separate release actions. This work does not merge the PR or deploy to production.

The real sandbox case passed two private-link publications and one verified-session publication, with one pre-existing successful £99 test charge after all three. The original £3,714.80 PDF remained byte-identical, while revised figures were £3,732.48, £3,738.46 and £3,744.44. The filed revision's cover, official financial forms and calculation appendix were inspected. No revision payment requests were observed.
