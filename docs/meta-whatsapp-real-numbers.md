# Direct Meta WhatsApp with the real Quibo numbers

## Current status (19 October 2026)

Intake messages without a refund figure use the approved text-only template
`lead_form_intake_text_formatted_v1`. Both source estimate bindings now select the
approved `lead_form_intake_refund_formatted_v1` replacement described below.
Production remains disabled.

Staging is deployed on direct Meta with real sender **+447414145403** and messaging
account **1140247398511626**. A fresh synthetic Sheet row triggered n8n execution
**476**, created the staging lead and sent the approved image intake template.
The corresponding outbound history row **d952404c-8b88-4d1c-a4ce-5693bb341cc2**
received Meta's **delivered** receipt at this run. Gabriel confirmed handset
receipt and the correct journey on 19 October. The first attempt (474) was accepted but later failed; its error code was
not captured, so do not assert a root cause for it.

Both one-shot append helpers are archived. The original Sheets workflow was
already active when the refund-message change began and remains active. Its synthetic-only batch and
recipient restrictions remain. Production **+447728327316** is prepared in source
but disabled: install and validate its separate credentials, apply the reviewed
consent-index migration and verify its own phone callback before controlled testing.
SMS still depends on Twilio and was explicitly deferred by Gabriel.

The sections below retain setup history; later dated verification supersedes the
earlier pending states. No Twilio balance, credit line or telephone ownership was
changed.

## Refund range and £99 message (19 October 2026)

Gabriel confirmed the Facebook answer is **monthly pay after CIS deductions**.
Submitted `lead_form_intake_refund_formatted_v1`, template ID **4198330323805631**,
to Quibo direct Meta, Utility / `en_GB`, with no header, footer or buttons. Meta
approved it as **Active - Quality pending**, category **Utility**. Both source
estimate bindings now select `meta:lead_form_intake_refund_formatted_v1:en_GB`.
The exact 964-character body is in
[n8n/whatsapp-refund-template.txt](n8n/whatsapp-refund-template.txt). It preserves
Gabriel's requested copy and adds the existing STOP instruction. Its positional
variables are first name, calculated low-to-high refund range and private link;
review samples use Alex, a synthetic range and a nonfunctional estimate URL.

Deployed the approved estimate binding to staging as Worker version
**6240a8eb-d174-4a60-8a4d-ccfe61d7da78**. Production's source binding is prepared,
but its provider remains disabled and production was not deployed. Read-back of
the approved editor matched the checked-in body exactly, with variables 1, 2 and 3.

The existing `declaredEstimateFrom` and `intakeTemplateFor` already supply the
refund range and private estimate link from the saved monthly answer. No second
calculator was added. Missing pay, VAT-gated outcomes and no-refund outcomes retain
the existing amount-free template. Invalid submitted pay is rejected before intake.

The running staging n8n workflow `VCvh0OvwyEa52rmo` was missing the monthly-pay
mapping. Published version **9225e8e8-0c13-4d0a-b695-4e75f687d23c** now passes
`String($json.monthly_pay_net_cis ?? '')` as `monthlyPay`. Its existing credentials,
synthetic batch, recipient restrictions, error workflow and activation were
preserved. The checked-in workflow export was refreshed from the running instance.
The future Facebook form must write its net monthly answer to `monthly_pay_net_cis`;
this task does not create or publish that future form.

The homepage's “Refund to your account” card now names the fixed £99 fee.
Dedicated Edge desktop and mobile captures verified the copy and no horizontal
overflow; the console had no errors or warnings. The submitted Meta preview was
also inspected with synthetic samples. Evidence is under
`.superpowers/browser-testing/evidence/refund-*.png`.

Validation: **6,350 tests passed**, 44 skipped; typecheck, lint (existing warnings),
Next build, OpenNext build and local Worker rendering passed. A separate review
found no blocking code issues; its documentation correction was applied. No new
WhatsApp message was sent to a recipient during this change.

## Text-only intake template (19 October 2026)

Gabriel requested removal of the image after confirming the formatted message.
Created **lead_form_intake_text_formatted_v1**, Meta template ID
**1262311486083162**, on Quibo direct Meta as Utility / `en_GB`. Its 501-character
body exactly matches the approved formatted message below, including both variables,
bold headings, paragraph breaks, document bullets, tax year, 30-minute guidance,
90-day return wording and STOP. The header is **None**, with no image, footer or
buttons. Synthetic review samples remain Alex and a nonfunctional staging link.

Meta approved the template as **Active - Quality pending**, category Utility.
Both environment bindings now select
`meta:lead_form_intake_text_formatted_v1:en_GB`. Production remains disabled. The existing sender already supports
headerless approved templates, so no transport code change is needed. Previous
media templates and the public sample asset remain available for historical
references and rollback; the selected text-only template will not attach them.

Deployed to staging as Worker **83ab6a6f-d929-4ea6-82d7-33159c9646b1**.
One-shot append execution **481** added the new synthetic lead; original Sheets
trigger execution **482** succeeded. Outbound message
**1bf09f04-2b37-4bdd-8ad3-fae5b0c6ab57** received Meta's **delivered** receipt from
**+447414145403**. Its audit row records
`meta:lead_form_intake_text_formatted_v1:en_GB`, confirming the headerless template
was selected. The stored body retains bold headings, blank lines, bullets, STOP
and the staging upload link. Phone rendering confirmation is pending.

The one-shot append helper was archived. The original workflow was already active
when this task started, so its activation and saved configuration were preserved.
The text-only preview was inspected in dedicated Edge, including zero images;
focused evidence: `.superpowers/browser-testing/evidence/meta-text-only-message.png`.
The full suite passed (**6,340 tests**, 44 skips), 28 focused sender/provider tests
passed, lint passed with existing warnings, environment-binding assertions passed,
and the Next/OpenNext build and staging deployment passed.

## Formatted intake template (19 October 2026)

Gabriel approved the clearer layout after confirming the real-number journey.
Submitted **lead_form_intake_media_formatted_v1**, template ID
**1791469642172625**, to Quibo direct Meta as Utility / `en_GB`. It retains the
existing image header, first-name and journey-link variables, tax year, 30-minute
preparation guidance, 90-day return wording and STOP instruction. The new layout
uses blank lines, bold section headings and bullet characters, with the journey
URL on its own line. No buttons or footer were added. Review samples use Alex and
a nonfunctional synthetic URL. The original approved template is retained.

Meta approved the new template as **Active - Quality pending**, category Utility.
Only preview's `META_WHATSAPP_INTAKE_TEMPLATE` now selects
`meta:lead_form_intake_media_formatted_v1:en_GB`. The estimate variant and production
activation are outside this formatting change. The previous template remains
approved and available for rollback.

Approved body:

```text
Hi {{1}}, it's Quibo. Thanks for asking for your CIS refund check.

*Your next step*
Open your secure link:
{{2}}

*Before you start*
Please set aside about *30 minutes*, somewhere you can sit down with your paperwork.

You'll need:
• Your CIS statements
• Your bank statements

*Tax year:* 6 April 2025 to 5 April 2026.

*You can come back later*
Your link stays live for 90 days. Whatever you send is saved, so you can pick up where you left off.

Reply *STOP* if you'd rather we didn't message you.
```

The Meta preview was visually inspected in dedicated Edge; screenshot:
`.superpowers/browser-testing/evidence/meta-formatted-preview.png` and the focused
`.superpowers/browser-testing/evidence/meta-formatted-message.png` (synthetic data).
The editor's fill operation did not initially update its preview; real keyboard
input plus placeholder correction was checked against the exact approved text
before submission. No token or customer journey URL was used in the review sample.

Deployment and verification: staging Worker **f3730271-e6b0-4f42-abc9-c98b292f8805**
uses the formatted template. Append execution **477** added the uniquely identified
synthetic row; original Sheets-trigger execution **478** completed successfully with
`ok=true`, `status=created`, `messageSent=true`. The authenticated Meta webhook set
outbound row **26b507c8-76b4-4802-ad8d-e4a39e21507d** to **delivered** from
**+447414145403**. Its stored body retains the exact bold headings, blank lines,
bullets, staging upload link and bold STOP instruction. No private link is recorded
here. Gabriel confirmed that the formatted version displays correctly on his
phone on 19 October.

The append helper was archived and the original workflow was deactivated again.
Production's template binding and disabled provider were verified unchanged. The
full suite passed (6,293 tests, 44 skipped); the sender/provider focused tests,
lint (existing warnings only), explicit environment-binding checks and OpenNext
staging build/deploy also passed. The old template remains available for rollback.

## New messaging account setup history (19 October 2026)

With Gabriel's explicit approval, created **Quibo direct Meta**, messaging account
**1140247398511626**, under Allen Living Limited, using Europe/London. Selected the
existing Quibo WhatsApp profile rather than creating a new profile. The creation
form explicitly included both existing numbers, `+447414145403` and
`+447728327316`. Read-back of the new account's WhatsApp accounts tab confirmed one
linked Quibo profile, status Connected and quality High. The new account summary
showed business Verified, account Approved and **No payment method found**.

This establishes the profile link, not working independent billing or outbound
delivery. The billing tab requires Gabriel's passkey reauthentication before its
options can be inspected. No payment method was added, number purchased, existing
credit line revoked or application sender configuration changed. Existing deployed
bindings below still reference messaging account `2210115749786416`. Before cutover,
verify the new account's API phone IDs, app/system-user access, templates and webhook
routing, then update the environment bindings and prove delivery. Do not assume
profile linking copied these assets or transferred billing for existing traffic.

After Gabriel added the payment method and signed into the dedicated setup
session, read-back confirmed a card on **Quibo direct Meta**. Both original phone
IDs in the table below remain unchanged on the new account. Its template list was
initially empty, so approvals must be recreated rather than assumed to transfer.
The new-device check subsequently cleared. Gabriel assigned **Quibo live** full
access to the new messaging account; the assistant added the missing **Quibo
staging** assignment under the approved setup and verified both in the account's
People tab. Quibo staging test and the prior asset grants were left unchanged.
No credentials, app subscriptions or deployed environment bindings have changed.
The prepared source bindings now require the new account and reject the old one;
both source provider flags remain disabled pending verification. The transport includes
the configured account as `messaging_account_id` on every Messages API send. This
explicit billing selection is needed when a token can reach multiple messaging
accounts on one phone; changing environment variables alone is not a billing
cutover. A regression test asserts the outgoing request's account selection.
See [Meta's account-selection documentation](https://developers.facebook.com/documentation/business-messaging/whatsapp/account-model-evolution/messaging/).

Submitted the utility estimate template on the new account as
`lead_form_intake_estimate_expectations_v2_hx2e262fbd8be8271a2732bd62e26379ba`,
language `en_GB`, three positional body variables, no header/buttons. Meta template
ID **29215505141378950** now reads **Active - Quality pending**, category Utility.
Its wording retains the existing
estimate, preparation expectations and STOP instruction, replacing em dashes with
ordinary punctuation. Review examples are synthetic and contain no live journey
token. The public `public/whatsapp/what-to-send.png` sample was subsequently uploaded
through the dedicated browser's local Playwright connection, because the MCP
upload tool could not access the repository folder. The intake template was
submitted as `lead_form_intake_media_hxc7605a5456c711d091598e96afe9d524`, `en_GB`,
Utility, image header and two body variables. New template ID **1582112797019292**
reads **In review**. No template was sent to a recipient.

The staging credential must next pass a read-only preflight against the new
account. A scoped hidden Terminal helper is awaiting Gabriel's existing approved
Quibo staging token; no secret is read from the browser or pasted into chat. Only
after validating the app, account membership, billing and templates may it install
the staging credential and configure the new account's subscription. Its mutation
step remains separate from the initial read-only check.

Read-only n8n helper execution **472** confirmed the Sheet contains five prior
synthetic rows, all for the approved test recipient, including duplicate old IDs.
That helper (`lPgCpbApRfQBfK2L`) was archived after reading. The original workflow
`VCvh0OvwyEa52rmo` remains inactive; its invalid old batch reference was replaced
with the verified synthetic-only batch `850485ac-e2fd-40e4-b02c-649f0e653433` in
preparation for a new uniquely identified row. No new row has been appended.

The source privacy register now names WhatsApp LLC for direct messaging and the
policy date is 19 October 2026. Official platform terms, the provider-region FAQ,
Data Processing Terms and UK transfer addendum were checked; Twilio remains named
while SMS paths remain. Desktop and mobile previews of the public entry were
captured and inspected; temporary preview tabs and server were closed afterward.

Validation of this code change: 6,292 tests passed, 44 skipped; focused sender,
webhook and intake tests passed; typecheck, lint (existing warnings only) and Next
build passed. OpenNext/Cloudflare preview built and ran; its disabled webhook
returned 404. An independent read-only review found no blocking issues. No new
message was sent and neither environment was deployed in this step.

## Staging activation on the independently billed account (19 October 2026)

The approved Quibo staging system-user token passed read-only API checks for the
existing Move37 app, the new account, both original phone IDs and both approved
Utility templates (`en_GB`). The token has the WhatsApp management and messaging
scopes. The image intake template is now approved as well as the estimate template.

A billing-metadata probe requesting `primary_funding_id` returned HTTP 400/code 10
because that field requires a Solution Provider business. Removing that unnecessary
field allowed the account check to pass. This diagnostic failure does not establish
an outbound messaging failure and does not require another Meta app or BSP.

Staging now explicitly enables `WHATSAPP_PROVIDER=meta` in source configuration,
using the new messaging account and the existing real staging number, restricted
to Gabriel's approved test recipient. Production remains disabled. The OpenNext
build and staging deployment succeeded (initial code version
`037d4b1c-d4fd-403e-9534-7baacd446f7c`); the helper then installed the staging token,
which publishes a subsequent Worker version, and allowed propagation before checks.

The hidden helper verified the callback challenge repeatedly, subscribed Move37 to
account `1140247398511626` and read back the staging phone override. Production
phone routing, the app default callback and prior subscribers were preserved. A
separate deliberately invalid webhook signature returned 403. Tokens and verification
secrets were not written into this document or chat.

Controlled append helper execution **473** successfully added one new Sheet row,
`synthetic-direct-meta-e2e-473`, for "Synthetic Direct Meta E2E Test", using the
synthetic-only consent batch above. That one-shot helper was archived immediately.
The original staging Sheets workflow was activated to test its actual row-added
trigger. Execution **474** succeeded with `ok=true`, `status=created`, and
`messageSent=true`. The outbound history row subsequently became **failed** via
a real Meta delivery webhook. API acceptance is therefore not handset delivery.
The workflow was deactivated after this test.

The failure exposed a diagnostic gap: the webhook discarded delivery error codes.
Added numeric-only structured failure logging, with a regression test proving
provider descriptions and recipient data are excluded and unrelated accounts are
ignored. The test failed before implementation and passed after it. The update
was deployed to staging as Worker `b0c7c775-76c8-4b86-990c-021f3a090120` for
one controlled diagnostic repeat; production remains disabled.

Append execution **475** and original row-trigger execution **476** succeeded with
`ok=true`, `status=created`, `messageSent=true`. The second real-number message was
**delivered**, confirmed by the authenticated Meta webhook and staging history.
There was no failure-code event for this successful repeat. The first failure's
cause remains unknown; do not attribute success to the logging-only change. Both
append helpers were archived and the original workflow was deactivated again.

Validation after the diagnostic change: **6,293 tests passed, 44 skipped**; all
nine webhook tests passed, typecheck passed, lint passed with the existing five
warnings and three informational notices, and OpenNext staging build/deploy passed.
Unused Meta pages were closed; the browser's required final tab was navigated to
`about:blank` to release the Meta page.

## Prepared configuration

The existing Move37 app (`971040175563797`) can serve both environments. Sender
identities are bound to their origin and Supabase project in `lib/whatsapp/provider.ts`;
an incorrect phone ID, sender, account or database disables Meta instead of falling
back to Twilio. Loopback remains available for isolated development.

| Environment | Sender | Phone ID | Database | Callback |
| --- | --- | --- | --- | --- |
| Staging | +447414145403 | 1156673040873524 | quibo-test, jrfyfzmvrepjnlefimwm | https://staging.quibo.co.uk/api/meta/whatsapp |
| Production | +447728327316 | 1283969978125193 | quibo-live, symmsokstcriudmhjdna | https://quibo.co.uk/api/meta/whatsapp |

Both are now linked to **Quibo direct Meta**, messaging account **1140247398511626**,
owned by Allen Living Limited, portfolio **1693100295675184**. The earlier account
**2210115749786416** remains separate and Twilio-funded. The deployment history
below describes that earlier configuration. On 16 October 2026 WhatsApp Manager showed
both numbers Connected, quality High, and the account Approved and business Verified.
This confirms ownership and displayed status, not successful direct API sending.

The source configuration now enables staging with `WHATSAPP_PROVIDER=meta`;
production remains `WHATSAPP_PROVIDER=disabled` pending its own verification. Staging
retains the sole recipient allowlist `+33695409569`; production accepts valid customer
numbers, subject to the existing consent and service-window gates. Production ignores
`META_WHATSAPP_SESSION_INTAKE=true`: automated intake always needs approved templates.
Neither real environment can use the Facebook test sender.

The reviewed real-number code was deployed to staging on 16 October as Worker
version `d2ad0d2f-c7a6-4cc4-86f7-ce2a15259e62`, with a staging-only runtime override
`WHATSAPP_PROVIDER=meta`. Its sender/account/database bindings are the real staging
values above; only Gabriel's test recipient is allowed. Source flags remain disabled
pending the complete handset proof, so a later normal deployment will disable Meta
unless that activation is deliberately recorded in configuration. Production has not
been deployed. The original test evidence remains in
[the worklog](meta-whatsapp-e2e-worklog.md); it does not prove either real sender.

Before the new deployment, staging's active Worker version was
`bb95c378-8307-424e-99b8-080fbbf6c318` (test sender). Three consecutive challenge
probes against the newly deployed callback returned 200 with the expected challenge;
a deliberately invalid HMAC returned 403. This verifies the endpoint, not Meta's
real event delivery. The full suite passed again with two workers: 6,290 tests,
44 skips. Lint, typecheck and the OpenNext build passed.

The staging-only installer subsequently installed the approved real-account access
token into the preview Worker and completed Meta webhook configuration. Meta read-back
confirmed the staging phone override is `https://staging.quibo.co.uk/api/meta/whatsapp`
and Move37 is subscribed to real account `2210115749786416`. All three prior Twilio
subscribers, the production phone's routing and the app's default callback were
unchanged. Both phones' prior configurations were saved in an owner-only local
baseline before mutation. The secret change published active Worker version
`3f6109ed-8529-4fb1-92d5-a7ea00a3bb70` using the same deployed code.

A first follow-up text reply through the authenticated staging app stopped at its
local recent-inbound guard. Gabriel then sent a fresh Hello to the real staging
number. The signed Meta webhook persisted it as received at 15:40:38 UTC on 16
October (message row `5fe4397d-4947-4c86-ac0e-e94f1fbd9798`, from the authorised
test recipient to `+447414145403`). This proves real-number inbound delivery and
the deployed handler's account, phone and signature checks.

The next app reply passed the local guards but returned HTTP 502 / Meta request
failed. No successful-send message row or provider message ID was returned.
Gabriel explicitly approved one diagnostic retry after automatic approval review
blocked an additional send because of the possible duplicate risk. Logging was
confirmed live with a harmless GET before that single retry at 16:34:06 UTC.
The Worker captured Meta HTTP 400, code 10, subcode 2593181, request correlation
`d67752ba-3c31-4e40-85ea-5048012c9d9d`. This confirms that the sending-permission
denial persists after successful real-number webhook configuration and inbound
receipt. Diagnostic tailing was stopped, and no further send was attempted.
Outbound acceptance, handset delivery and the full lead flow remain unproven.
Production webhook configuration remains pending.

## Templates and image

WhatsApp Manager currently shows these existing templates as Utility and Active:

- Intake, two body variables: `lead_form_intake_media_hxc7605a5456c711d091598e96afe9d524`.
- Estimate, three body variables: `lead_form_intake_estimate_expectations_v2_hx2e262fbd8be8271a2732bd62e26379ba`.

The Meta names contain Twilio's appended `hx…` suffix. A friendly Twilio name or HX
Content SID alone is not a Meta template identifier. Both environments use
`meta:<exact-name>:en_GB`. The estimate v2 matches the existing Twilio configuration;
it does not promise a sign-in email at capture.

Before activation, read these through the Graph API with the real-account token and
confirm status APPROVED, category UTILITY, language en_GB and exact component/variable
shape. A later reclassification is rejected by the sender. No template approval request
has been submitted by this change.

The transport supports one BODY and an optional single IMAGE HEADER, refusing buttons,
other headers, duplicates and named/gapped variables. Only the configured intake image
template may use the fixed public `/whatsapp/what-to-send.png` image on its own origin.
Both live image URLs returned 200/image/png on 16 October. Provider approval sample
handles are never substituted as send-time images. The staff picker remains text-only
and excludes image templates, matching its existing Twilio behaviour. History stores
the rendered body, as it does for the existing Twilio media intake.

## Credentials and access

Use separate employee system users/tokens for the real staging and production
integrations; leave **Quibo staging test** and its test-account permissions unchanged.
Assign only the existing Move37 app and real Quibo messaging assets required for sending,
template reading and phone webhook configuration. Meta's current setup guide requires
Manage app on the app and management access on the messaging account. Record the exact
grants and obtain any required administrator approval before creating tokens.

Tokens need `whatsapp_business_messaging` and `whatsapp_business_management`; use
`business_management` only if the selected setup/management operation requires it.
The existing test-account token cannot access the real Quibo account. Separate tokens
allow independent rotation, but shared-WABA permissions can cover both phone numbers:
the application sender/database checks provide environment isolation, not phone-scoped
token permissions.

Install the following Worker secrets separately for `preview` and `production`:

- `META_WHATSAPP_ACCESS_TOKEN`: the environment's real-account token.
- `META_WHATSAPP_APP_SECRET`: the existing Move37 app secret, for signature validation.
- `META_WHATSAPP_VERIFY_TOKEN`: independently generated for each environment.

Use Cloudflare's secret UI or an interactive `wrangler secret put NAME --env ENV` prompt.
Never paste credentials into chat, source files or command arguments. Presence in
`secret list` is not proof that a value is non-empty or correct. Wait for secret-version
propagation and verify repeated results.

## Confirm billing and registration before changing a phone

The live Quibo account's payment method is still **Credit line: TWILIO INC.**, marked
Default. The billing screen offers Add payment method. No payment method, credit-line
or partner change has been made. Do not assume direct Graph access bypasses Twilio's
credit line or the suspended account's consequences.

Establish the supported release/handover and direct Meta payment arrangement with the
account owner and, if required, Twilio/Meta support. Confirm that each number is usable
by the Move37 app through Cloud API. Do not blindly deregister, delete, re-register,
remove Twilio's partner access or change its two-step PIN. Such changes can interrupt
both numbers. Any required ownership OTP needs working SMS/voice access; Twilio's
suspension may prevent receiving it. Moving WhatsApp provider access is distinct from
porting the underlying telephone number or replacing SMS/voice service.

## Phone-specific webhook routing

Both senders share one account, so do not point an account-wide override at staging.
Preserve Move37's existing default Supabase callback and snapshot existing subscriptions
and each phone's `webhook_configuration` before changing them. Subscribe Move37 to the
real messaging account if needed, preserving other subscribers and existing overrides.

For each phone, Meta's documented request is `POST /<PHONE_ID>` with:

```json
{
  "webhook_configuration": {
    "override_callback_uri": "<that environment's callback from the table>",
    "verify_token": "<that environment's verification secret>"
  }
}
```

After credentials and prerequisites are ready, enable Meta for callback verification,
verify the challenge, set the phone override, then read it back using
`GET /<PHONE_ID>?fields=webhook_configuration`. Confirm the app is subscribed to the
account's messages events. Each callback verifies HMAC and filters both account ID and
phone ID before touching its own database. Wrong-number events are acknowledged and
ignored. Template/account-level notifications still use the app's default callback;
phone overrides apply to supported fields such as messages and delivery receipts.

## Release and evidence

Implementation validation on 16 October 2026: full Vitest **6,290 passed, 44 existing
skips**; focused messaging/intake/webhook suite **215 passed**; TypeScript, Biome and
Next build passed. OpenNext built and ran locally: homepage 200, unconfigured Meta
challenge 404. Independent review found no critical or important introduced issues.
No visible application UI was changed. Real-number handset verification is pending.

Account setup on 16 October created two employee system users and verified their
assigned assets after reading the settings back:

| User | ID | Move37 app | Quibo messaging account | Quibo WhatsApp presence |
| --- | --- | --- | --- | --- |
| Quibo staging | 61595670381744 | Full access / Manage app | Full access | Phone numbers (view only), Messages |
| Quibo live | 61595373964481 | Full access / Manage app | Message templates (view only) | Phone numbers (view only), Messages |

Both requested separate 60-day tokens for Move37 with only
`whatsapp_business_messaging` and `whatsapp_business_management`. Meta initially
required another Allen Living administrator's approval; the completed requests now
show Approved. Gabriel manually generated and entered the staging credential into
the hidden Terminal helpers. It was subsequently installed into staging during the
webhook setup above. Production's credential has not been installed or tested. No
token value was exposed to chat. The test system user's permissions remain unchanged.

### Controlled staging send attempt

The new staging token was subsequently generated and checked through Meta's API.
It is a valid SYSTEM_USER token for Move37 (`971040175563797`) with both WhatsApp
scopes. Its API identity is Quibo staging, app-scoped ID `122093407977522346`,
which differs from the Business Settings ID above. Do not reject it by comparing
those two namespaces directly. No token value is recorded here.

Real-account phone reads and the two expected APPROVED / UTILITY / en_GB template
checks passed. A single text-send attempt from `1156673040873524` to Gabriel's
authorised test recipient was rejected with HTTP 400, code 10, subcode 2593181:
“You do not have the necessary permissions to send messages on behalf of this
WhatsApp Business Account.” Meta returned no message ID, and no message was sent.

Further read-only diagnostics found:

- WABA, business and Move37 app health each report `can_send_message=AVAILABLE`.
- The staging phone reports CLOUD_API, CONNECTED, LIVE, but its OTP
  `code_verification_status` is EXPIRED. This alone does not establish why sending
  was refused or justify re-registering an already-connected number.
- Real-WABA subscriptions contain only Twilio Voice App - prod
  (`713285137508430`), Twilio Message Events (`7140899846025065`) and Twilio
  (`178145949230870`). Move37 is not subscribed. This is a webhook setup gap;
  its absence alone does not prove the cause of the send-permission error.
- Business Settings separately confirms Quibo staging has full access to the
  Quibo messaging account and message access to its WhatsApp presence. The
  installed Move37 app lists both granted WhatsApp scopes.

Do not attribute this error to an invalid token or definitively to billing. This
initial test made no subscription, phone override, registration, credit-line or
payment changes. The subsequent webhook setup above added Move37 and the staging
phone override only. Neither real sender has passed delivery or the complete lead
flow yet.

Automatic approval review refused production's messaging-account Everything grant
because it includes payment information, user assignment and settings management.
The narrower template-view and message grants above were assigned instead. Their
adequacy for Graph reads and phone-specific webhook setup remains unverified until
the token is available. Broader phone-management access was not granted. Billing
options inspection was also blocked by automatic approval review; no payment,
credit-line, registration or partner settings were changed.

1. Obtain the real-account credentials and settle registration/billing prerequisites.
   Review and publish the direct Meta/WhatsApp recipient and transfer disclosure before
   customer activation: the current subprocessor register names Twilio for messaging
   but has no direct Meta/WhatsApp entry. Verify the applicable contracting entity and
   terms rather than copying Twilio's transfer mechanism onto a different provider.
2. Release the reviewed code and migration through the repository's normal PR flow.
   The consent-index migration `20261016110000` is already applied to quibo-test.
   Read-only inspection on 16 October found production still had the old partial index;
   apply the reviewed migration through the release workflow before enabling callbacks.
3. Configure staging's secrets, enable its real sender, verify the phone-specific
   callback, and send a fresh synthetic intake to `+33695409569` using the approved
   template. Verify image, rendered body, private link, delivered/read status and
   correct journey on the handset. Also verify replies and STOP/START persistence.
4. Configure production independently after staging passes. Verify its callback and a
   controlled production send, correct sender and production-only journey; never reuse
   a staging private link or customer case. Require actual handset receipt.
5. Record sender IDs, deployment version, migration evidence and delivery results.
   Only then describe either real environment as active. No real-number send or
   callback override has yet been performed.

## Rollback

Set `WHATSAPP_PROVIDER=disabled` to stop WhatsApp sending and processing. Twilio is still
suspended; selecting it is not a working delivery rollback. Preserve message and consent
history. Restore only the affected phone's previous webhook override from its snapshot;
leave the default app callback and the other environment untouched. SMS remains on
Twilio and is outside this WhatsApp migration.

## Remaining Twilio work, deferred until WhatsApp passes

Gabriel chose WhatsApp/email wherever possible, then explicitly asked to keep SMS
code pending and finish WhatsApp first. No SMS implementation or configuration was
changed. Preserve these paths until a separately agreed replacement is verified:

- Returning-customer journey SMS in `lib/leads/return-link.ts`, including its stored
  recipient check and ten-minute throttle.
- Manual staff SMS in the admin composer and `/api/admin/whatsapp/send`.
- Phone authorisation codes in `/api/upload/authorize-code`. The requirement is
  currently disabled in both environments; do not weaken the authentication gate.

Read-only Supabase SMTP checks confirmed both environments already use Mailgun EU
(`smtp.eu.mailgun.org`, port 587, `hello@quibo.co.uk`). Supabase's configured email
limits were 30/hour for test and 100/hour for production. These checks confirm SMTP
configuration, not delivery or the Mailgun plan's remaining allowance.

The existing local Twilio credentials returned 401/code 20003 when attempting to
read either Quibo telephone number. Ownership, current SMS/voice routing and porting
eligibility therefore remain unverified. No ordinary voice implementation was found
in the application. Keep the numbers and Twilio account until ownership/routing and
any necessary port or release have been resolved; direct Meta does not replace the
underlying telephone service.

Retain historical message IDs, consent events and legacy callbacks while their
remaining consumers are audited. The Twilio backfill/template submission scripts
and SDK can be retired after the WhatsApp cutover and history requirements are
verified. No Twilio account cancellation, number deletion or port request was made.

References: [Meta webhook overrides](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/override/),
[system-user setup](https://developers.facebook.com/documentation/business-messaging/whatsapp/get-started#step-5-create-a-system-user-and-generate-a-permanent-access-token),
[Meta's template header payload example](https://whatsapp.github.io/WhatsApp-Nodejs-SDK/api-reference/types/TemplateObject/).
