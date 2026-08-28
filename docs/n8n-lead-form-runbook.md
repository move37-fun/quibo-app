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
  --yes
```

- `--consent-statement-file` must hold the **verbatim** wording shown on the live
  Facebook form at the time it was checked — not a paraphrase, and not the wording of an
  earlier or draft version of the form. This is what `whatsappNamedInConsent` is derived
  from downstream (Task 7's route reads it off the batch, never off the request), so an
  inaccurate snapshot silently mis-decides whether WhatsApp may be used for every lead
  this batch ever accounts for.
- **Eyeball the derived value on the FIRST lead of a new batch, before letting the rest
  of the batch flow — and check it in BOTH directions.** `consentNamesWhatsApp`
  (`lib/lead-form/consent-wording.ts`) reads the snapshotted wording and decides whether
  the unattended sender may open WhatsApp at all. Read the first row's `messageSent` in
  the sheet, and `whatsapp_opt_in` on the lead (`true` = the wording named the channel,
  `NULL` = it did not), against what the form actually says. The two directions are not
  the same job and only one of them is recoverable:

  - **A `true` is the one that can hurt someone.** Do not accept it because it looks
    right — read the snapshotted wording and satisfy yourself it names WhatsApp as a
    channel **we** may use to contact **them**, **unconditionally**. A wrong `true`
    means we message people on a channel their consent never covered: not a nuisance,
    an unlawful send under UK GDPR Art. 6/7 and a WhatsApp Business Policy breach, and
    it cannot be taken back once the message lands. The wordings that look like consent
    and are not: an inbound offer ("you can message **us** on WhatsApp"), a separate
    field's label ("would you like us to message you on WhatsApp?"), a channel offered
    only to people who **separately opt in**, and a **third party** named as the sender.
    If the wording is any of those, stop the batch — do not let the rest flow.
  - **A `false` costs a message, not a person.** The matcher errs towards not sending,
    so an oddly-phrased but perfectly valid statement can come back `false` and the
    whole batch is captured silently with `messageSent: false` and no WhatsApp. Known
    cases: a "reply STOP to stop WhatsApp messages" line, and a statement that both
    grants the channel and separately offers it as an inbound one. That is a matcher
    problem to fix in code — **never** a reason to reword the snapshot, which must stay
    verbatim.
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

_**Still outstanding, and it is human ops rather than code:** wiring the n8n workflow
itself, the Google Sheet trigger, and walking the go-live checklist. Nothing in this
branch builds them and no task will — they are console work in n8n and Google, done by
whoever switches the pipeline on. The Quibo side they talk to is finished: the endpoint,
its `LEAD_FORM_TOKEN` gate (documented in [deployment.md](deployment.md)) and the
`LEAD_FORM_TEMPLATE_SID` template are all in place._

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
