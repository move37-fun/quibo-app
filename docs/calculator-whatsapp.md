# Calculator signup WhatsApp

## Manual estimate reminder

Staff use the existing approved Utility template picker on a lead's Messages tab
or in the WhatsApp inbox. It is available inside and outside the 24-hour reply
window and previews the complete rendered message before the separate **Confirm
send** click. Other approved Utility text templates remain available. No
follow-up is scheduled. The original `calculator_estimate_reminder_v1` does not
appear in that picker because Meta classified it as Marketing. The revised
`calculator_estimate_document_reminder_v2` is approved as Utility and appears in
the staging picker.

The revised reminder's preparation path fills the first name, low-to-high
refund range, and private upload link for calculator signups with no CIS or
bank/card uploads and a positive estimate. It reuses an active link where
possible. If the state cannot be established, it leaves the fields blank for
staff to check and enter manually. The send route still checks template
approval, WhatsApp permission, STOP suppression, and test lead restrictions.

James's proposed wording is held separately as
`calculator_estimate_document_reminder_v3` for a Meta Utility approval trial. It
replaces the conditional upload sentence with "It looks like you haven't
uploaded your bank statements yet" and removes the no-action sentence. Preview
the exact synthetic-sample payload with
`node --import tsx scripts/submit-calculator-whatsapp-templates.mts --reminder-v3`.
Submit only this trial with `--reminder-v3 --submit` after supplying the Quibo
WABA credentials. The existing v2 remains approved. The picker reads approved
Utility templates from Meta, so staff must verify the document-state claim
before sending v3.
Submitted through WhatsApp Manager to Quibo direct Meta WABA `1140247398511626`
on 28 October 2026. Meta assigned template ID `1082970977892612`; read-back
now shows category **Utility**, language **English (UK)**, and status
**Active - Quality pending**. Only synthetic samples were supplied, and no
customer message was sent.

The admin composer now prepares v3 with the same three values as v2. On staging,
an existing synthetic case with uploaded documents showed the warning and kept
Send disabled. A new synthetic calculator capture with no documents filled the
first name, positive estimate range, and private staging upload link. After
reviewing that preview, an admin sent v3 to the configured allowlisted test
handset on 28 October 2026. The send route returned `200`, and the stored
WhatsApp message reached `delivered` with James's wording and the staging link.
This verifies provider delivery status, not handset viewing or production use.

The template source is `estimateReminderWhatsAppTemplate` in
`config/calculator-whatsapp-templates.ts`. Preview it with
`npx tsx scripts/submit-calculator-whatsapp-templates.mts --reminder` and submit
only that template with `--reminder --submit` using the Quibo WABA credentials.
It must be approved as English (UK), body-only Utility by the active provider
before an out-of-window send will work. The revised wording describes the
customer's existing CIS estimate and document upload without promising a payout.

Submitted to the Quibo Meta WhatsApp Business Account on 27 October 2026 as
template ID `1824967598927465`. Meta changed its category from Utility to
Marketing. The admin picker deliberately excludes Marketing templates because
the current WhatsApp consent gate only covers Utility messages. This exact
wording is not sendable through the current flow; a different approved Utility
template or a separately reviewed Marketing-consent path is needed.

The revised `calculator_estimate_document_reminder_v2` was submitted to the same
Quibo WABA on 27 October 2026 as template ID `1102221802726626`. Meta returned
`PENDING` and category `UTILITY` at submission. It was subsequently approved as
Utility and appeared in the staging admin picker. An authenticated admin sent it
once from the staging lead's Messages tab to the allowlisted test recipient after
reviewing the filled preview and clicking **Confirm send**. The send API returned
`200` with a persisted message, and the staging message record reached
`delivered`. The stored body contained the first name, refund range, and private
staging upload link; the audit row recorded a successful v2 template send. This
proves staging provider delivery status, not handset viewing or production delivery.

New calculator signups receive their private journey link through `sendIntakeLink`,
using calculator-only wording. Facebook submissions retain their existing templates.
Returning email addresses use a dedicated, throttled WhatsApp case-link message
through the same sender. They create no duplicate case and fire no conversion event.

The estimate template contains first name, refund **range** and private estimate
link. Its wording uses WhatsApp single-asterisk bold for the estimate and expiry.
The figure-free template covers absent pay, VAT/region gates and no refund due;
it must never substitute sample amounts. Both explain how to return later and
that the link expires 90 days after registration. The expiry wording is derived
from `UPLOAD_TOKEN_TTL_DAYS` when preparing the approval payload.

The server calculates the range with `declaredEstimateFrom`, the same helper as
the linked estimate page. Consent naming WhatsApp, STOP suppression, provider
restrictions, inbox persistence and audit history remain in the shared sender.
An unavailable template or failed send does not undo a saved lead.

## Template approval and activation

Source wording and synthetic approval examples live in
`config/calculator-whatsapp-templates.ts`. Preview the exact Meta request payloads:

```sh
npx tsx scripts/submit-calculator-whatsapp-templates.mts
```

To submit for approval on Quibo's independently billed WABA, provide
`META_WHATSAPP_ACCESS_TOKEN`, `META_WHATSAPP_BUSINESS_ACCOUNT_ID` and
`META_WHATSAPP_GRAPH_VERSION` through the environment, then run:

```sh
npx tsx scripts/submit-calculator-whatsapp-templates.mts --submit
```

This creates templates, sends no messages and does not deploy or enable a provider.
Inspect WhatsApp Manager before retrying a partial submission. The templates must
be approved as **UTILITY**, with language `en_GB`, a BODY only, and positional
variables in the declared order. The app checks the approved template list at send
time; a pending/rejected or Marketing template cannot send.

| Runtime binding | Meta reference |
| --- | --- |
| `META_WHATSAPP_CALCULATOR_ESTIMATE_TEMPLATE` | `meta:calculator_intake_refund_v1:en_GB` |
| `META_WHATSAPP_CALCULATOR_TEMPLATE` | `meta:calculator_intake_link_v1:en_GB` |

Both environment blocks contain these references. Production's provider remains
disabled in this change. Activation requires template approval and the separate
provider rollout. Local/staging sends still require an allowlisted test recipient.
If using Twilio instead, create the same wording in its Content API and set the
corresponding `CALCULATOR_ESTIMATE_TEMPLATE_SID` (three variables) and
`CALCULATOR_TEMPLATE_SID` (two variables). Missing calculator bindings never fall
back to Facebook's templates.

Submission uses [Meta's template creation endpoint](https://www.postman.com/meta/whatsapp-business-platform/request/uvx80vi/create-template-w-text-header-text-body-text-footer-and-2-quick-reply-buttons).
If the token lifetime or approved wording changes, submit a newly versioned
template and update the bindings after approval.

## Submission record, 20 October 2026

Both templates were submitted through WhatsApp Manager on the Quibo direct Meta
account (`1140247398511626`), using the dedicated Edge profile. The saved bodies
match the source wording, including single-asterisk emphasis, and use synthetic
variable samples only. Both were observed as **In review**, category **Utility**,
language **English (UK)**. No customer messages were sent.

| Template | Meta template ID |
| --- | --- |
| `calculator_intake_refund_v1` | `1613458643572088` |
| `calculator_intake_link_v1` | `1612537657553573` |

Template approval, handset delivery and provider activation remain outstanding.

## Returning customers and hyphens, 20 October 2026

`sendReturnLink` sends the existing private estimate/upload link to the stored
mobile, never a replacement number from the request. The shared sender selects
`META_WHATSAPP_RETURN_TEMPLATE` (`meta:returning_case_link_v1:en_GB`), honours STOP,
and records provider acceptance and the rendered body in the inbox. The app
reports `sent`, `recent` or `failed` and shows only the last four phone digits.
Every state points to the direct email sign-in button, using the case email
address and clicking the emailed link. The WhatsApp template explains the navbar
option because the message itself has no email sign-in button.
The WhatsApp link resumes the private case; it does not establish an email session.

The source payload is `returningCaseWhatsAppTemplate` in
`config/calculator-whatsapp-templates.ts`: Utility, English (UK), body only, one
positional variable containing the private case URL. No greeting or estimate
variable is required. The exact copy includes the email alternative and STOP.
Preview the exact payload with
`npx tsx scripts/submit-calculator-whatsapp-templates.mts --returning`.
Create it on Quibo direct Meta and require Utility approval before enabling it.
The references in both Wrangler environment blocks fail safely until it exists.

Read-only inspection in WhatsApp Manager found seven active templates on the
Quibo direct Meta account. None of their message bodies contained U+2014 (em dash)
or U+2013 (en dash). The refund range was generated by `intakeTemplateFor`, which
now uses a standard ASCII hyphen for Facebook and calculator messages. Calculator
approval samples and the historical Twilio submission bodies also use hyphens.
Historical delivered messages are preserved.

## Returning-case submission record, 20 October 2026

Submitted `returning_case_link_v1` on Quibo direct Meta, template ID
**2253269142253751**, category **Utility**, language **English (UK)**. Read-back
confirmed **In review**. Its body matches `returningCaseWhatsAppTemplate`, including
paragraph breaks, WhatsApp emphasis, one private-link variable, the email alternative
and STOP. The only sample is the nonfunctional synthetic
`https://quibo.co.uk/upload/exampletoken`. No messages were sent.

Meta's pre-submission category check recommended Authentication for the initial
"Your sign-in link" heading. The submission was cancelled at that warning, before
creation. The heading now says "Your case link", accurately describing the existing
private case URL, and the email alternative says "click the link sent to your email
inbox". The revised wording was accepted for Utility review. Neither the credential
model nor the application's sign-in acknowledgement has changed.

Template approval and handset delivery remain unverified. Production's
`WHATSAPP_PROVIDER` remains disabled; this submission does not activate or deploy it.
