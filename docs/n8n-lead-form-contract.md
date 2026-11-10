# Facebook lead-form contract

The ongoing Facebook → n8n → Quibo intake remains supported. The cohort-import
command and admin import list are retired.

## Ad-specific WhatsApp routing

For the three `Quibo_UK_Leads_PriceTest_2026-11` ads sharing one Instant Form and
[this Sheet](https://docs.google.com/spreadsheets/d/1HoJkUMi8m2LQmwuR70V6ibNafldDCirLPBgNs9jZ13s/edit?gid=1320596782),
n8n must send the exact Meta `ad_id` as the string `adId` alongside `formId`.
The supplied Sheet's `Quibo_UK_Campaign3_MonthlyPay_v2` tab has both `ad_id`
and `form_id` columns. The caller never supplies a template SID.

⚠️ **Meta's own Lead Ads to Sheets integration writes PREFIXED ids**, and the
QA rows that validated this contract on 6 November 2026 were typed by hand with
bare numerics, so the prefix went unnoticed until real traffic arrived. Live rows
carry `ad_id` = `ag:52552654771940`, `form_id` = `f:1607155283985948`,
`adset_id` = `as:…`, `campaign_id` = `c:…`, lead id `l:…`, phone `p:+447…`. Map
the ad ID with the prefix removed:

```
{{ String($json.ad_id ?? '').replace(/^ag:/, '') }}
```

`loadAdTemplates` also strips a leading `ag:` server-side since the 9 November 2026
fix, so a mapper that forwards the raw value still routes correctly. Both layers
are deliberate: an unknown ad ID is a legitimate fallback rather than an error, so
a missed match is invisible from Quibo's side, and on 9 November it silently routed
three real leads (one from the £49 ad) to the generic template and the pay-at-end
journey. An ad ID that still cannot be placed is now logged as
`[lead-form] ad id is not in the template map`.

Meta Ads Manager showed all three draft ads selecting
`Quibo_UK_Campaign3_MonthlyPay_v2` (form ID `1607155283985948`) on November 6,
2026. The form itself was listed as **Active**. The verified ad IDs and submitted
template names are:

| Ad | Meta ad ID | Approved Meta WhatsApp template |
| --- | --- | --- |
| `Ad1_£99_WhenReady` | `52552654771940` | `lead_form_intake_refund_99_v1` |
| `Ad2_£49_Upfront` | `52552670745940` | `lead_form_intake_refund_49_v1` |
| `Ad3_£149_DoneForYou` | `52552670745740` | `lead_form_intake_refund_149_v1` |

Set `LEAD_FORM_AD_FORM_ID=1607155283985948` on the Quibo Worker. Configure
`LEAD_FORM_AD_TEMPLATES` with these ad IDs and the approved Meta Cloud API
template references:

```json
{
  "ads": {
    "52552654771940": { "estimateSid": "meta:lead_form_intake_refund_99_v1:en" },
    "52552670745940": { "estimateSid": "meta:lead_form_intake_refund_49_v1:en", "offer": "upfront_49" },
    "52552670745740": { "estimateSid": "meta:lead_form_intake_refund_149_v1:en", "offer": "guided_149" }
  }
}
```

The three templates were active in the production WhatsApp Business account on
November 6, 2026. Each has two body variables: `{{1}}` first name and `{{2}}`
refund range. Their dynamic URL button takes the private link as the third
application variable. Meta receives only the suffix after the template's fixed
`https://quibo.co.uk/` prefix. For an outcome without a quotable refund range,
the shared `META_WHATSAPP_INTAKE_TEMPLATE` supplies the existing figure-free
message for Ad1. That generic message does not name £99. A known Ad1 lead with
no usable monthly-pay answer therefore receives no price in WhatsApp; guaranteeing
£99 wording for that case needs a separately approved figure-free £99 Meta
template configured as Ad1's `fallbackSid`. Do not put £99 in the shared default,
which also serves missing and unknown ad IDs. The paid offers use
`META_WHATSAPP_AD_PAYMENT_TEMPLATE` when
no range can be quoted. Quibo derives the £49 and £149 offer from the exact
ad mapping; n8n must not decide a price from a Sheet row. The configuration
keys retain their legacy `Sid` names, but values
here are Meta references, not Twilio Content SIDs. The selected template still
passes through Quibo's consent, suppression, provider and outbound-audit checks.

For the form named by `LEAD_FORM_AD_FORM_ID`, an absent or unknown `adId` uses
the existing Facebook intake template, including its existing estimate/no-figure
selection. A missing or invalid map returns 503 when a nonblank `adId` is
supplied; that is a configuration failure, not an unknown ad. Other forms
retain the legacy template routing. The map is separate
from `LEAD_FORM_CONSENT_CONFIG`; both must be configured for the finalized form.

Staff can change each offer video at `/admin/offer-hero-video` without a deployment.
Paste a publicly viewable YouTube or Vimeo URL and save. Clearing a URL restores
that offer's bundled MP4 and a still from it. The £99 setting also controls the
classic calculator homepage. The video player loads only after a visitor clicks
the still. This setting is separate from `/admin/journey-video`, which controls
the customer walkthrough.

The form's contact-information statement shown in Meta on November 6, 2026 was:
"We’ll send your estimate by WhatsApp to the phone number below. By submitting,
you agree Quibo can use your details to work out your CIS refund estimate and
contact you about it by WhatsApp or email. Withdraw any time." The form also
displayed the monthly-pay question "Roughly what do you earn each month, after
CIS comes off? For example, £3,000". Its trusted consent entry can therefore
use `statementSource: "meta_form_definition"` and `whatsappNamedInConsent: true`;
keep the exact statement text and form ID together in the configuration. Verify
the live form again before activation if it is edited.

```json
{
  "version": "2026-11-06-price-test-v1",
  "forms": {
    "1607155283985948": {
      "statement": "We’ll send your estimate by WhatsApp to the phone number below. By submitting, you agree Quibo can use your details to work out your CIS refund estimate and contact you about it by WhatsApp or email. Withdraw any time.",
      "statementSource": "meta_form_definition",
      "whatsappNamedInConsent": true,
      "formName": "Quibo_UK_Campaign3_MonthlyPay_v2",
      "campaignId": "52552654771540",
      "campaignName": "Quibo_UK_Leads_PriceTest_2026-11"
    }
  }
}
```

The current production importer does not send `adId`, so it keeps using the
default message even after this configuration is set. The Campaign 3 n8n workflow
[`xUvFQnBTdHECRp0w`](https://move-37.app.n8n.cloud/workflow/xUvFQnBTdHECRp0w)
is built but inactive. It watches the new Sheet, routes exact ad IDs and the
unknown-ad default to Quibo's authenticated endpoint, then writes intake status,
lead ID, private link, message status and error to columns R:V. The old importer
watches a different Sheet and remains active. Replace it at launch rather than
running two production Sheet watchers together.

On November 6, 2026, three manual n8n executions with synthetic Sheet data
created staging leads and resolved the expected Documents, £49 upfront and £149
guided links. The three staging WhatsApp sends were withheld: their approved
Meta templates fix the button prefix at `https://quibo.co.uk/`, while staging
creates `https://staging.quibo.co.uk/` links. Quibo refuses to send a button
whose origin differs from the approved template. Those manual input rows were
removed after testing.

The workflow was then temporarily pointed at staging and the separate
`Campaign3_QA_2026-11-06` tab in the same Sheet and activated. A real
Google Sheets `rowAdded` poll ran execution `569`: it read a complete synthetic
Ad3 row, created a staging guided lead, and wrote `needs_review`, the lead ID,
private link and `message_sent = FALSE` to columns R:V. The review state is
expected from the template-domain guard. A prior test row entered one cell at
a time triggered while incomplete (execution `568`) and failed for missing
`leadgenId`; Meta's normal whole-row append still needs live verification. The
workflow was unpublished and restored to the original production Sheet tab,
endpoint and credential after this isolated QA test.

Separately, the staging admin sender used Meta's Cloud API to submit each of
the three approved templates to the authorised test number with synthetic
values and a safe `https://quibo.co.uk/plumber-tax-calculator` button. The
outbound log and per-template audit show provider status `delivered` for all
three. This verifies template rendering and delivery, but it does not verify
the paid private links through the Sheet-triggered path. Test those buttons
after the paid routes are available on the production domain or after
staging-domain template copies are approved.

An additional atomic append on the same QA tab then exercised the unknown-ad
default all the way through the active polling workflow (executions `570` and
`571`). The complete row triggered n8n, Quibo created a lead with the existing
figure-free Meta template, and the Sheet write-back recorded `created`, the
lead ID, private link and `message_sent = TRUE`. The Meta outbound log shows
`delivered`. The temporary append nodes were removed; the campaign workflow
was again unpublished and restored to its original production tab, endpoint
and credential. The QA tab retains only synthetic test evidence.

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
The supplied Sheet's verified answer column is
`_roughly_what_do_you_earn_each_month,_after_cis_comes_off?`, matching the form's
question. Map that column to Quibo's `monthlyPay`; the existing production
importer converts a selected pay band to its midpoint. Missing values remain
blank; no gross-revenue column is a substitute. The separate staging workflow
uses `monthly_pay_net_cis` for its own Sheet, not for this one.

Quibo stores the answer and uses `declaredEstimateFrom` for both the WhatsApp
refund range and the private estimate page. The template receives first name,
formatted low-to-high refund range and opaque private link as variables 1, 2 and 3.
The amount never enters the URL. Missing, VAT-gated or no-refund estimates use the
existing message without an amount. Invalid or nonpositive submitted monthly pay
is rejected by the intake endpoint with HTTP 400 before creating a lead or sending
a message. The three approved ad messages are owned by the production Meta
WhatsApp Business account. Verify their wording and button destinations there
before activation; the earlier [£99 draft](n8n/whatsapp-refund-template.txt)
is not the source for the £49 or £149 offers.

Meta's £99 template samples an `/upload/<token>/documents` URL. The £49 and
£149 templates sample `/cis-refund-guided/<token>`; both templates have a
dynamic `https://quibo.co.uk/` prefix, so the £49 ad can use the actual
`/cis-refund-upfront/<token>` destination. The paid journeys now exist on
`develop` behind a staging-only gate and require Stripe test keys. On November
6, 2026, synthetic staging leads traversed both tokenised offers: the £49
checkout paid in Stripe test mode and returned to Documents; the £149 checkout
paid in Stripe test mode and returned to the guided thank-you page. The standard
£99 calculator showed the same £3,144–£3,843 range for £3,000 monthly net pay,
captured a lead and opened Documents. Its existing Meta WhatsApp message reached
provider status `read` in the staging outbound log. This does not verify delivery
of the three ad-specific templates through the intake path. Complete the
production launch gate and payment configuration before activating the
production Sheet workflow.

The paid pages now have an explicit `AD_CHECKOUT_LIVE_ENABLED` runtime switch.
It is `false` in production and the staging pages still require test Stripe keys.
The live switch can be set to `true` only after the £49/£149 refund and cancellation
terms are approved and published, the production Stripe endpoint's five event
subscriptions are confirmed, and a controlled live purchase confirms the
purchase record and correct destination. The production Stripe secret and webhook
secret names are present in Cloudflare, but their values were not verified;
the publishable key is live. Keep the campaign
n8n workflow inactive until the full Sheet-to-WhatsApp path has been checked.

Retries retain the same `leadgenId`; the existing idempotency rule prevents
a second lead or automatic message. Do not use this sample to contact anyone.

The old batchId contract stays available during the compatibility window. Verify
successful formId requests in the deployed test environment before removing that
adapter or running the lead-import contraction. External workflow access is required
to perform this switch; a prepared mapping is not evidence that the switch happened.

One-time future lead imports use a purpose-built n8n workflow. Such a workflow must
preserve captured consent evidence and existing duplicate/suppression behaviour.
There is no maintained CSV import command or import-batch registry.
