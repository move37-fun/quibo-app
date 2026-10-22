# Facebook lead-form contract

The ongoing Facebook → n8n → Quibo intake remains supported. The cohort-import
command and admin import list are retired.

Deploy the additive consent migration and compatible worker before configuring
`LEAD_FORM_CONSENT_CONFIG` or changing the workflow. The configuration is a JSON
object with a `version` and `forms` keyed by Meta's exact form ID. Each form declares
`statement`, `statementSource` (`meta_form_definition`, `operator_attestation`, or
`not_captured`) and nullable boolean `whatsappNamedInConsent`. Optional fields are
`formName`, `privacyNoticeUrl`, `campaignId` and `campaignName`.

Use the form's actual wording and operator declaration; do not infer WhatsApp
permission with a substring or regex. Missing evidence remains null. A null or
false declaration captures the lead without sending an automatic WhatsApp message.
Missing or invalid configuration stops new form-based intake before inserting anything.

Update the existing HTTP node to send `formId` from the originating Meta form ID
instead of `batchId`. Keep the current `LEAD_FORM_TOKEN` bearer credential. Do not send
both identifiers. If the sheet exposes `form_id`, the n8n expression is
`{{ $json.form_id }}`; verify that actual field against the workflow before changing it.

```json
{
  "leadgenId": "l:1234567890",
  "formId": "f:1234567890",
  "name": "Synthetic Example",
  "mobile": "+447911123456",
  "email": "example@example.invalid",
  "consentAt": "2026-10-07T10:00:00Z"
}
```

Keep optional `campaign` and `ref` mappings where present. The monthly answer must
be pay **after CIS deductions**, for one month, not gross revenue or annual pay.
Use the Facebook question “What do you usually get paid each month, after CIS
deductions?” and map its answer to the Sheet column `monthly_pay_net_cis`.
The staging workflow now passes that column to Quibo as
`monthlyPay = {{ String($json.monthly_pay_net_cis ?? '') }}`. Missing values remain
blank; no gross-revenue column is used as a substitute. The future Facebook form's
question-to-Sheet mapping must use this exact column.

Quibo stores the answer and uses `declaredEstimateFrom` for both the WhatsApp
refund range and the private estimate page. The template receives first name,
formatted low-to-high refund range and opaque private link as variables 1, 2 and 3.
The amount never enters the URL. Missing, VAT-gated or no-refund estimates use the
existing message without an amount. Invalid or nonpositive submitted monthly pay
is rejected by the intake endpoint with HTTP 400 before creating a lead or sending
a message. The replacement estimate message is
recorded verbatim in [n8n/whatsapp-refund-template.txt](n8n/whatsapp-refund-template.txt),
including the £99 fee, tax year, preparation time, return-later wording and STOP.

Retries retain the same `leadgenId`; the existing idempotency rule prevents
a second lead or automatic message. Do not use this sample to contact anyone.

The old batchId contract stays available during the compatibility window. Verify
successful formId requests in the deployed test environment before removing that
adapter or running the lead-import contraction. External workflow access is required
to perform this switch; a prepared mapping is not evidence that the switch happened.

One-time future lead imports use a purpose-built n8n workflow. Such a workflow must
preserve captured consent evidence and existing duplicate/suppression behaviour.
There is no maintained CSV import command or import-batch registry.
