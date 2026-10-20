# Calculator signup WhatsApp

New calculator signups receive their private journey link through `sendIntakeLink`,
using calculator-only wording. Facebook submissions retain their existing templates.
Returning email addresses retain the existing throttled SMS path and receive no
additional signup WhatsApp message.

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
