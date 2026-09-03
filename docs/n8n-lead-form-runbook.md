# n8n Facebook lead-form runbook

How to bring the Facebook → n8n → `POST /api/leads/from-lead-form` pipeline live, and
what to do once it is. **Started here (Task 5); finished in Task 11**, once the endpoint
(Task 7), the intake sequence (Task 6) and the workflow itself exist to run.

## Before the first lead

Facebook's Instant Form gives no CSV to import from — n8n watches the Google Sheet the
Meta connector writes to and posts each lead to Quibo one at a time, over HTTP, as it
arrives. `scripts/import-lead-cohort.ts` therefore cannot mint a `lead_import_batches`
row as a side effect of importing rows, the way it does for a CSV cohort. Instead, mint
the batch **up front**, once, before the workflow is switched on — using the script's
`--create-batch` mode:

```bash
npm run import:lead-cohort -- --create-batch \
  --cohort fb-lead-form-sep-2026 \
  --platform meta_lead_ads \
  --imported-by you@example.com \
  --consent-statement-file ./fb-form-consent.txt \
  --consent-statement-source meta_form_definition \
  --whatsapp-named-in-consent true \
  --yes
```

- `--consent-statement-file` must hold the **verbatim** wording shown on the live
  Facebook form at the time it was checked — not a paraphrase, and not the wording of an
  earlier or draft version of the form. It is the **evidence** behind the consent these
  leads gave, and behind the `--whatsapp-named-in-consent` declaration below — nothing
  parses it, but a wrong snapshot means the declaration was made against wording the
  leads never saw, and a third-party form cannot be re-read historically.
- **`--whatsapp-named-in-consent` is REQUIRED, and it is a legal judgement you are
  making — not a box to tick past.** Read the Facebook form's wording yourself and answer
  one question: **does it name WhatsApp as a channel WE may use to contact THEM,
  unconditionally?** Pass `true` or `false` (exactly those words — `yes`, `1` and a bare
  flag are all refused, because a value we had to interpret is not a declaration). It is
  stored on the batch and read directly by the sender; **nothing parses the wording**.
  Two generations of pattern-matching were tried here and each shipped a defect in the
  unrecoverable direction, which is why this is now a human's call, recorded once per
  campaign alongside the wording that evidences it.

  These all look like consent and are **`false`**:

  | Wording | Why it is not permission |
  | --- | --- |
  | "You can message **us** on WhatsApp if you have questions." | an inbound channel we offer, not permission to initiate |
  | "Would you like us to message you on WhatsApp?" | a separate optional field's label |
  | "…only to customers who **separately opt in**." | conditional on a second act this lead has not performed |
  | "**Third parties** will contact you on WhatsApp." | says nothing about what Quibo may do |
  | "We will **not** contact you on WhatsApp." | the opposite of permission |

  **Both directions cost something, and only one is recoverable.** A wrong **`true`**
  means we message people on a channel their consent never covered — an unlawful send
  under UK GDPR Art. 6/7 and a WhatsApp Business Policy breach, and it cannot be taken
  back once the message lands. A wrong **`false`** means the batch is captured with
  `messageSent: false` and nobody gets a WhatsApp; the leads and their upload links still
  exist, and a human can send by hand. **When you are unsure, pass `false`** and ask.

  It is nullable in the database and NULL means *never declared* — every batch minted
  before the column existed, and every CSV import, which is not asked. **The sender
  treats NULL as `false`**, so an undeclared batch is never messaged. That is the safe
  default, not a bug to work around: declare the batch properly rather than backfilling
  the column.
- `--consent-statement-source` is `meta_form_definition` if the wording was read
  straight from the form (preferred) or `operator_attestation` if a human is attesting
  to it (`not_captured` is not offered — a batch minted today has no excuse for not
  knowing what the form said).
- Preview first with `DRY_RUN=1` (prints the row it would insert, writes nothing);
  `--yes` is required for the real write. The target Supabase project is whichever
  `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` are configured (`.dev.vars` locally) —
  printed loudly before anything is written, because this writes to a real project.
- The command **REFUSES** to run without every one of `--cohort`, `--platform`,
  `--imported-by`, `--consent-statement-file` and `--consent-statement-source`, naming
  whatever is missing, and refuses `--csv` alongside `--create-batch` (this mode imports
  nobody — it only mints the provenance row). That refusal is the safety property the
  whole pipeline rests on: no batch, no recorded consent wording, no leads may flow.

On success the command prints the new `lead_import_batches.id` (a UUID) to stdout and
nothing else — capture it.

**Where the id goes:** into the n8n workflow itself, as the static `batchId` field in
the HTTP Request node's JSON body that calls `POST /api/leads/from-lead-form` (alongside
`leadgenId`, `name`, `mobile`, `email` read per-row from the sheet). It is not an env var
on the Quibo side — every submission from this workflow carries the same `batchId` until
the batch is superseded (a new form, a new consent statement, or a corrected wording all
mean minting a new batch and updating the node, never editing this one:
`lead_import_batches` is append-only).

**Gate: no real lead may flow through this pipeline before the n8n Cloud sub-processor
disclosure is live in production.** `config/subprocessors.ts` records n8n GmbH as an
`active` sub-processor (added in this feature's Task 1), but that only reaches a real
data subject once the branch carrying it has shipped to `quibo.co.uk` — a disclosure
sitting on an unmerged branch satisfies nobody. Confirm `/privacy` on production names
n8n before switching the n8n workflow on, not just before merging the PR.

**The workflow itself now exists**, as an importable export at
[n8n/facebook-leads-workflow.json](n8n/facebook-leads-workflow.json) — six nodes,
watching the `facebook_leads` tab of the **Quibo_Leads** spreadsheet. Its wiring, the
exact sheet columns it needs and the two n8n credentials to create are documented in
[n8n/README.md](n8n/README.md). Import it, re-select the credentials, paste the batch
uuid over `REPLACE_WITH_BATCH_UUID`, and it is ready to switch on.

The **WhatsApp template also exists and is APPROVED**: `lead_form_intake`,
`HXa1991cfb1c1124ed78b5a8b8a5bd3e6a`, `en_GB` — Meta approved it as UTILITY, confirmed
against the Twilio Content API on 1 Sep 2026 (this line previously said "submitted", which
was stale). Wording and the reasons behind it in [deployment.md](deployment.md).

A **media-header version** carrying pictures of the two documents
(`lead_form_intake_media`) is prepared but not yet submitted — it cannot be, until the
image is live on production. See "The media-header version" in
[deployment.md](deployment.md) for the forced ordering.

_**The staging pipeline is live and proven** (31 Aug – 1 Sep 2026): the workflow is
imported and active, both credentials are provisioned, the sheet carries its `id`
idempotency column, and a real row has run end to end — lead created, link minted and
audited, WhatsApp delivered and recorded. **The duplicate check ran and passed**: the same
row re-submitted returns `duplicate` and sends nothing. Statement parsing is confirmed
working too._

_**Still outstanding is the production cutover only:** a fresh batch minted from the live
form's verbatim wording, the URL repointed with its own separate production token, the n8n
sub-processor disclosure live on production `/privacy`, and the disclosed staging token
rotated. See [n8n/README.md](n8n/README.md) §3._

## Secrets

- **`OPS_ALERT_NUMBER`** — the on-duty staff mobile (bare `+E164`, e.g.
  `+447911123456`) that receives an SMS the moment a subbie's CIS documents or bank
  statements land (`lib/ops/notify.ts`). It exists because `AI_PARSE_ENABLED` and
  `EXPENSE_CATEGORISE_ENABLED` are both admin-triggered by choice — nothing else tells
  anyone the wait for that click has started, and with ads running and leads arriving
  outside UK hours that is where the journey can stall silently, after the subbie has
  done everything asked of them. Unset ⇒ alerts are OFF, not an error — local dev and
  preview have no number, and an upload behaves identically either way. Set it per
  environment with `wrangler secret put OPS_ALERT_NUMBER`, **in a real terminal**: run
  non-interactively (a coding agent's bash tool, a `!`-prefixed command, CI without a
  pipe) it reads the value from **stdin**, happily uploads an **empty string**, and
  still prints `✨ Success! Uploaded secret` — so `wrangler secret list` shows the name
  is set while the value is `""`, and only `readEnv`'s `length > 0` check notices
  (alerts silently stay off rather than erroring).
