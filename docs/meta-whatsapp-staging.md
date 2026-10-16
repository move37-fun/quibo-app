# Direct Meta WhatsApp: staging test

This is the historical Facebook test-number setup. For the real staging and production
numbers, use [the real-number cutover runbook](meta-whatsapp-real-numbers.md). The new
source configuration replaces the test sender and remains disabled pending real-account
credentials, billing and webhook verification; the existing live test deployment has
not yet been replaced.

The staging-only Meta transport replaces Twilio for WhatsApp when explicitly selected.
SMS still uses Twilio. Production is blocked from selecting Meta in this release.
Google Sheets → n8n → `/api/leads/from-lead-form` is unchanged, including its shared
`LEAD_FORM_TOKEN`, consent evidence and leadgen-ID duplicate protection.

Completed checks and historical execution evidence are in the
[end-to-end worklog](meta-whatsapp-e2e-worklog.md).

## Configure the Meta test account

Staging uses `WHATSAPP_PROVIDER=meta` for the controlled test. The existing Move37 app
(`971040175563797`) owns test sender `+15556485608`, phone ID `1162597370267284`,
and test messaging account `2232799234125287`. Meta's test screen shows Graph
`v25.0`, and `+33695409569` is already a verified recipient. The dedicated system
user is **Quibo staging test** (`61595617433910`). Its token-generation request
`39104419939202568` was approved, and all three staging secrets are configured.
The test account's Move37 subscription now has an override to the staging callback;
API read-back verified this on 16 October 2026. The app's default webhook is unchanged.

Meta's setup guide requires **Manage app under Full control** on the app and
management access to the WhatsApp account. The initial Test app/template-view roles
could read sender and subscription metadata, but the override POST returned 403,
code 200. After Gabriel explicitly approved Manage app and Everything on the test
messaging account only, the existing token completed the override successfully.
Do not grant this user any real Quibo messaging asset. See
[Meta's system-user setup](https://developers.facebook.com/documentation/business-messaging/whatsapp/get-started#step-5-create-a-system-user-and-generate-a-permanent-access-token).

For a future cutover, keep `disabled` until credentials are installed, then enable
`meta` for callback verification and subscribe the test account before triggering
any lead. The callback returns 404 while the provider is disabled.

In Meta's developer app, add WhatsApp and use its test phone number. Add and verify
the controlled recipient `+33695409569` in API Setup. Record the test phone number ID,
WhatsApp Business Account ID, displayed sender number and supported Graph API version.
Use the version shown in Meta's API Setup; this app has no version default.

Set these **staging Worker** secrets using Cloudflare's dashboard or a real interactive
terminal (`npx wrangler secret put NAME --env preview`). Never paste them into chat,
commit them, or run `secret put` without a TTY or a pipe containing the actual value.

- `META_WHATSAPP_ACCESS_TOKEN`: token for this test WABA, with
  `whatsapp_business_messaging`; template listing also needs
  `whatsapp_business_management`. Temporary API Setup tokens expire.
- `META_WHATSAPP_APP_SECRET`: developer app secret for raw-body HMAC verification.
- `META_WHATSAPP_VERIFY_TOKEN`: a random secret chosen for webhook verification.

Configure the following staging environment bindings:

```dotenv
WHATSAPP_PROVIDER=meta
BASE_URL=https://staging.quibo.co.uk
META_WHATSAPP_PHONE_NUMBER_ID=<test phone number ID>
META_WHATSAPP_BUSINESS_ACCOUNT_ID=<test WABA ID>
META_WHATSAPP_FROM=<test sender in +E164 format>
META_WHATSAPP_GRAPH_VERSION=<version from Meta, for example v23.0>
META_WHATSAPP_TEST_RECIPIENTS=+33695409569
META_WHATSAPP_SESSION_INTAKE=true
```

The example Graph version is illustrative, not a recommendation of the latest version.
Keep production's provider unset (Twilio). Do not copy staging's sender or settings there.
The allowlist is mandatory and applies to inbound messages, statuses and outbound sends.

The existing Move37 app already has a default webhook at
`https://ruusxpkkmwtljxxulhbq.supabase.co/functions/v1/whatsapp-status`. Preserve it.
Use an account-specific callback override for the **test account only**, via
`POST /<test-account-id>/subscribed_apps` with `override_callback_uri` and
`verify_token`. First inspect the account's current subscriptions and preserve any
existing override for rollback. Never apply this change to the real Quibo account,
which includes both registered UK numbers. See
[Meta's callback override reference](https://www.postman.com/meta/whatsapp-business-platform/request/13382743-1293399e-36eb-47a3-8b15-4a0fe8f2a9c4).

For the test-account override use callback `https://staging.quibo.co.uk/api/meta/whatsapp`, supply the
verification token, subscribe to the WABA's `messages` field and ensure the app is
subscribed to the test WABA. GET verification alone does not prove event subscription.
POST callbacks require `X-Hub-Signature-256` signed with the app secret and must identify
the configured WABA and phone ID. Do not substitute the access token for the app secret.

## End-to-end proof

The default `hello_world` test template does not carry Quibo's private journey URL.
The explicit session-intake mode therefore sends a plain service reply, never pretends
that reply is an approved template, and still requires both capture consent and no
recorded withdrawal. The customer-service window must be opened on the **new Meta sender**.
Old Twilio messages and SMS cannot open it. This mode deliberately omits any refund
figure from the message; the opaque link resolves the estimate when one was declared.

1. Deploy this branch through the staging release workflow, including the consent-index
   migration. Configure the bindings and subscribe the webhook.
2. From the verified recipient's WhatsApp, send `Hello` to Meta's test sender. Confirm
   an inbound row appears in the staging admin inbox with `status=received`.
3. Append a fresh synthetic row to `Quibo_Leads_Staging` / `facebook_leads` using a new
   leadgen ID and the controlled number. Preserve the existing synthetic batch's
   operator attestation. Do not activate the unrelated original workflow permanently.
4. Run the n8n staging intake using synthetic consent batch
   `850485ac-e2fd-40e4-b02c-649f0e653433`. The old workflow's original batch is absent
   in staging, so verify the HTTP node's batch before running it. Restore temporary
   workflow changes afterwards. This remains synthetic evidence, not proof of a Facebook form.
5. Verify the response has a captured lead and `messageSent:true`, then verify actual
   handset delivery and the opaque journey link. `messageSent` means API acceptance,
   not handset delivery; require a delivered/read receipt as separate evidence.
6. Reply from the handset, then send a staff reply in the admin conversation. Repeat
   the same leadgen ID: it must return duplicate and send nothing further.
7. Send `STOP`: confirm every matching lead is withdrawn, a consent event is stored,
   and another fresh intake to that number sends nothing. Send `START` to restore an
   explicit withdrawal; a never-asked `null` permission must stay `null`.

If the window is closed, lead and link creation still succeed but `messageSent:false`
is expected. Send another inbound message, then use a new synthetic leadgen ID for
another automation test: duplicate capture deliberately does not resend.

## Approved templates

For business-initiated sends, disable `META_WHATSAPP_SESSION_INTAKE` and configure
`META_WHATSAPP_INTAKE_TEMPLATE=meta:<name>:<language>` for two positional BODY variables
(first name, link). Optionally configure `META_WHATSAPP_ESTIMATE_TEMPLATE` for three
variables (first name, range, link). They are separate from Twilio's `HX…` settings.
Only Meta-approved UTILITY templates containing a single BODY component are accepted.
Marketing, buttons, headers, named variables and mismatched variables are refused.
The admin template picker uses this same validated list.

## Storage, retries and rollback

Existing `whatsapp_messages.twilio_sid` is a legacy opaque identifier column. Meta IDs
are stored as `meta:wamid.…`, retaining Twilio history without a message-table migration.
Incoming messages retain Meta's event timestamp; retries cannot reopen an old window.
An inbound `receiving` row means consent processing has not completed and the callback
must retry. Delivery receipts update statuses monotonically; receipts whose message row
has not arrived return a retryable error. STOP/START confirmations are best-effort and
claimed once by the completion update.

The consent-index migration replaces a partial unique index with ordinary uniqueness.
PostgreSQL permits multiple NULLs under ordinary uniqueness, so manual permission changes
still coexist and `ON CONFLICT(message_sid)` works for both providers' callbacks.

To disable Meta, set `WHATSAPP_PROVIDER=twilio` or remove it. Existing Meta history remains.
Twilio sends will still fail while the account is suspended. To disable WhatsApp entirely,
use `WHATSAPP_PROVIDER=disabled`. No automatic provider fallback occurs.

Production requires a separate review: real sender onboarding/number migration, durable
token permissions, utility template approvals, privacy/subprocessor disclosures and
production delivery evidence. Returning-customer SMS replacement is separate work.

Protocol references: [Meta developer hub](https://whatsappbusiness.com/developers/developer-hub/),
[Meta's Cloud API collection](https://www.postman.com/meta/whatsapp-business-platform/overview),
[Meta's webhook HMAC example](https://github.com/fbsamples/whatsapp-api-examples/blob/main/signature-validation-with-webhooks-payloads/app.py).
