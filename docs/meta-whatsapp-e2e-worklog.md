# Facebook lead-to-WhatsApp end-to-end worklog

Historical task notes are retained below to preserve evidence as the Things note reached its safe size limit. The agreed synthetic-Sheets-row scope passed on 16 October 2026. Facebook form submission remains untested because the form does not exist.

## Staging preparation, 16 October 2026

- Deployed commit `1a83eca8` manually to **staging only**; Worker version `7226fac9-2eb7-4909-8e72-cdde90f38053`. PR #712 remains open and unmerged.
- `WHATSAPP_PROVIDER=disabled`. Test phone ID `1162597370267284`, messaging account `2232799234125287`, sender `+15556485608`, Graph `v25.0`, recipient allowlist `+33639980000`, session intake prepared. Production configuration unchanged.
- Generated a random verification secret and stored it in the staging Worker. Local recovery copy is ignored and restricted to its owner; never print its value. Access token and app secret remain absent.
- Applied `20261016110000_whatsapp_consent_conflict_index.sql` to **quibo-test** in one transaction; read-back confirms ordinary unique index and one migration-history entry. No other migration was pending.
- Fresh local verification: 6,272 tests passed, 44 existing skips; lint and typecheck passed; Next and OpenNext builds passed; production dependency audit found zero vulnerabilities. Live staging homepage returned 200, Meta GET and POST both returned 404 as expected while disabled. GitHub checks rerun on the configuration commit.
- Synthetic lead and n8n preflight are prepared in ignored `.superpowers/meta-whatsapp-e2e/lead.json` and `workflow-preflight.json`. No row submitted; original workflow remains inactive with its original batch. Activate before appending the row when the live test is ready.
- Meta token request `39104419939202568` still shows Request sent, awaiting another Allen Living administrator. No Meta message sent; existing app default Supabase webhook preserved.
- Remaining: approved access token, app secret, enable Meta for callback verification, inspect and override the test account subscription only, then run the handset proof in [the runbook](meta-whatsapp-staging.md). If verification fails, restore `WHATSAPP_PROVIDER=disabled`.

## Test-account connection, 16 October 2026

- Meta approved token generation. Gabriel entered the access token and app secret
  directly into staging secret prompts; no credential values entered chat.
- Deployed runtime commit `3f6851ee` to staging as
  `a46c3017-e624-4c0f-b1ce-3242bbe78941`, with Meta selected and the sole recipient
  `+33639980000` allowlisted. Eighty focused messaging/intake tests and lint passed.
- Verified live callback challenge: correct token returns 200 and the challenge;
  wrong token returns 403. No synthetic callbacks were written to the database.
- Token authenticated against test phone `1162597370267284` and read test account
  subscriptions. The original subscriber was Meta's DevX webhook app. Adding
  Move37 succeeded, but its callback override returned 403 / code 200.
- Gabriel explicitly approved Everything on test messaging account
  `2232799234125287`, then Manage app on Move37 after Meta's current guide confirmed
  that requirement. The phone role remains view-only plus Messages. No real Quibo
  messaging asset was assigned; no default app webhook was replaced.
- The retained token then completed the override. API read-back confirms Move37
  (`971040175563797`) routes this test account's messages to
  `https://staging.quibo.co.uk/api/meta/whatsapp`. Meta's own subscriber remains.
  The original subscription snapshot is saved locally for rollback.
- Manual-only Sheets helper `kzuFyr8wGYonzXMd` was created in n8n project GABRIEL,
  folder Quibo. It remains inactive and unexecuted. Original intake workflow also
  remains inactive. Waiting for the handset's Hello before submitting a fresh row.

## Live inbound and outbound runtime repair, 16 October 2026

- The handset's Hello arrived at 11:33:39 UTC. Staging accepted Meta's HMAC and
  persisted inbound message `e621a9af-b290-4930-8443-4fbab1cfe98f`, from the
  controlled recipient to the test sender. No synthetic webhook was used.
- Template lookup initially returned 502. Numeric-only Graph diagnostics showed
  no upstream response; safe transport diagnostics identified a TypeError.
  A credential-free local workerd reproduction proved `redirect: "error"` is
  unsupported. `manual` constructs successfully and refuses redirect responses
  through the existing non-2xx guard, without forwarding credentials.
- Deployed corrected runtime `95ca03c9` to staging, Worker version
  `bb95c378-8307-424e-99b8-080fbbf6c318`. Live authenticated template lookup now
  returns 200 with zero supported utility templates; session intake remains the
  explicit test mode. Focused messaging/intake tests: 194 passed; lint passed.
  The preceding diagnostic revision passed all 6,273 tests, with 44 existing skips.
- Manual helper execution `470` appended synthetic row `synthetic-meta-e2e-470`.
  The first parameter mutation was rejected; the corrected parameter update was
  published before the next poll. Verify the automatic trigger before treating
  this row as processed. Original parameters are saved locally for restoration.

## Successful end-to-end proof, 16 October 2026

- Helper execution `470` appended `synthetic-meta-e2e-470`. Automatic trigger
  [execution 471](https://move-37.app.n8n.cloud/workflow/VCvh0OvwyEa52rmo/executions/471)
  ran 11:42:09–11:42:14 UTC. Intake returned `ok:true`, `status:created`,
  `messageSent:true`; the sheet write-back recorded the same result.
- Lead/case `5590a5c5-dd8f-434b-a616-17525fbff09a` belongs to synthetic address
  `gabriel+meta-e2e-470@move37.fun`. Auth user and profile share ID
  `0484c544-64d5-48f3-9be2-cf14ece6702d`. The case is the lead row; email ownership
  matches. `verified_profile_id` remains null until verified account adoption,
  as designed. Creating the account is not proof of email ownership.
- Upload-link record `ab672ff4-55fb-44eb-b443-fd6be9bcdb91` resolves to that lead,
  expiring 14 January 2027. The private URL is deliberately omitted here.
- Outbound message `a3ee31ea-460a-41a8-8daf-677284707e6c` was accepted at
  11:42:13 UTC and advanced to `delivered` through Meta's callback. Gabriel
  confirmed **Message received; correct journey opens** on the handset.
- Original workflow parameters were restored exactly and read back; workflow is
  inactive. The temporary manual helper was archived. Production and Move37's
  default Supabase webhook remain unchanged.
- Final local full suite: **6,275 passed, 44 existing skips**; lint and typecheck
  passed; Next/OpenNext build and staging deployment succeeded. PR #712 remains
  open and unmerged; GitHub validation is still running on the latest code.
- This proves a session-window test using Meta's free test sender. It does not
  prove Facebook form-to-Sheets, an unsolicited approved-template send, real
  Twilio-number migration, or live handset STOP/START and admin replies.

## Production Meta form test, 22 October 2026

- Submitted one synthetic lead through Meta's Lead Ads Testing Tool using form
  `Quibo_UK_Campaign3_MonthlyPay_v1-copy` (`1858661271969719`), £2,500 monthly
  pay net of CIS, a unique `@move37.fun` test address, and Gabriel's previously
  confirmed controlled WhatsApp recipient. Meta showed its completed form.
- Meta lead `l:1628642882376972` appeared in the production Google Sheets
  trigger with matching form ID `f:1858661271969719`. It is marked organic;
  the test tool supplied no campaign, ad set, or ad ID. Production n8n
  [execution 512](https://move-37.app.n8n.cloud/workflow/DpzvwzhHUErpmMPR/executions/512)
  ran automatically at 15:56:24–15:56:31 UTC. Quibo returned `ok:true`,
  `status:created`, `messageSent:true`, lead/case ID
  `1d16e974-f346-46eb-9493-cf1390210d0f`; the Sheet write-back marked
  `intake_status:created`, `message_sent:true`, with a private link present.
- Opened that private link in Edge. The production estimate displayed the
  submitted £2,500 monthly pay and a £3,110–£3,801 range; its Documents link
  opened the token-specific case journey and greeted the synthetic lead.
  The account creation is reported by the journey UI but Auth/profile records
  were not directly queried. Gabriel confirmed receiving the WhatsApp and
  supplied its private estimate link; it exactly matched the link returned by
  execution 512. Opening that received link in Edge showed the same £2,500
  monthly pay and £3,110–£3,801 estimate, with a Documents link. The test
  proves the form-to-Sheet-to-handset path, but not ad-attributed delivery
  because the test lead was organic.

## Historical Things worklog

Verify the existing n8n workflow as if the Quibo Facebook campaign were running. A user submitting the campaign form must create a new row in Google Sheets, automatically trigger and complete the n8n workflow, and receive a WhatsApp message containing their tokenized journey link. The same flow must create an account in the Quibo database and open a case linked to that lead.

Use a test lead and a controlled WhatsApp number. Check actual message receipt and open the tokenized link to confirm that it reaches the correct lead's journey. Record the n8n execution and resulting lead, account, and case records, plus any failed step, in the task worklog.

## Log
- 2026-10-15 — Started; moved to Today. Gabriel confirmed controlled recipient +33639980000 and that the Facebook form does not exist yet. Full campaign-to-Sheets verification is therefore blocked.
- 2026-10-15 — Targeted code checks passed: 90 tests across app/api/leads/from-lead-form/route.test.ts and lib/lead-form/{intake,consent-config,intake-template}.test.ts (Vitest, maxWorkers=2). This verifies mocked behavior, not live delivery or database records.
- 2026-10-15 — Staging test admin authenticated successfully in the dedicated Edge profile. Known workflow: https://move-37.app.n8n.cloud/workflow/VCvh0OvwyEa52rmo; sheet: https://docs.google.com/spreadsheets/d/1nor3E3zAzF3F6npDdx0TQQPnrLsWMApMC8mCLoxuyzw/edit (facebook_leads tab). The connected wandr-n8n server returned no Quibo workflows and rejected the known ID as not found or inaccessible. Opening the workflow tab succeeded, but browser snapshot inspection was rejected: “MCP tool call requires approval, but approval policy is never.” Current workflow activation, credentials and executions remain unverified.
- 2026-10-15 — No LEAD_FORM_TOKEN or LEAD_FORM_TEMPLATE_SID was available in the checked local env files or shell, so a direct authenticated staging intake test could not run either. No campaign row submitted, no WhatsApp sent, and no new test lead/account/case verified. Existing docs describe an older staging success; that is historical evidence only.
- 2026-10-16 — Resumed with move37-n8n access restored. Actual workflow targets staging.quibo.co.uk and Quibo_Leads_Staging, sheet 1FZKBBNBTlIUYQc8rbDne-iZgfx7_dCh2U9o4XrXGuWo, facebook_leads gid 862730116. Original workflow was inactive, all five credentials attached, sheet empty. Original batch a0445213-7972-4090-9abe-3977ee78e5f9 is absent from quibo-test (the batch table was empty).
- 2026-10-16 — Created synthetic-only operator-attestation batch 850485ac-e2fd-40e4-b02c-649f0e653433 quoting Gabriel's controlled-test request, temporarily used it and activated the workflow. Appended synthetic-e2e-20261016-0818, Synthetic Facebook E2E Test, gabriel+fb-e2e-20261016-0818@move37.fun, p:+33639980000, consent_at 2026-10-16T08:15:19.538Z. First append execution 460; repeated the same idempotency key in execution 462 after no initial trigger. Sheet rows 2 and 3 remain as synthetic evidence.
- 2026-10-16 — Automatic trigger execution 463 (08:18:09–08:18:26 UTC) reached the staging endpoint; all three HTTP attempts returned 401 Unauthorised. Failure write-back succeeded on row 2; row 3 remains unprocessed. n8n labels the execution success because its error branch completed; intake FAILED. Evidence: https://move-37.app.n8n.cloud/workflow/VCvh0OvwyEa52rmo/executions/463 . No matching lead/profile exists, so case/link and WhatsApp delivery remain unverified. Cloudflare preview lists LEAD_FORM_TOKEN, but presence does not prove nonempty or matching; no local/shell copy is available. Attached credential is Simplified Custom Auth account (UyaHH91Zr2RYAc8w).
- 2026-10-16 — Restored the original HTTP parameters and verified workflow inactive. Temporary manual sheet helper JZHVbBo5wmCHEJ1T archived after final read-back (464). Synthetic batch retained as append-only test evidence. Task remains incomplete; checklist preserved. Next: reconcile the staging LEAD_FORM_TOKEN and n8n bearer credential, then rerun the same controlled submission with valid test consent configuration. Confirm lead, Auth/profile, case association, WhatsApp receipt and journey ownership. Facebook form-to-Sheets remains a separate untested hop until the form exists.
- 2026-10-16 — After Gabriel updated the staging token and n8n credential, automatic execution 466 (08:26:10–08:26:14 UTC) AUTHENTICATED and created lead/case d1eb1449-66bd-43ad-a402-7d0b14ef0760, Auth user/profile 4bba6095-d99e-4085-a66f-6fb6b2c817f0 (email gabriel+fb-e2e-20261016-0818@move37.fun), and upload-link record f3de2c43-888e-4181-b7ca-d25b0ba8faff. HTTP response: ok:true, status:created, messageSent:false. Sheet write-back confirmed. Opened its private link in an isolated Edge context: /upload/<token> redirected to /documents and greeted Synthetic. Database token resolves to the correct lead, expires 2027-01-14, not revoked. The case is the lead row, with matching account email; verified_profile_id remains null until verified sign-in, as designed.
- 2026-10-16 — Attached staging Worker logs and submitted synthetic-e2e-20261016-whatsapp-diagnostic (same controlled phone and account email). Automatic execution 469 created test case 6b83a51f-b52b-411b-9efe-8db9592572a6 but again returned messageSent:false. Exact Worker error: template send failed; authentication failed, account AC2281a40d63acd95dabe3f2f93b01e656 with status 4 is not active. No matching phone row has declined WhatsApp and no suppression event exists. No outbound message row was created. Evidence: https://move-37.app.n8n.cloud/workflow/VCvh0OvwyEa52rmo/executions/466 and /executions/469.
- 2026-10-16 — Original intake parameters and inactive state restored again; retry helper nQ80hn94iyQCl58Y archived. Screenshot capture rejected both /private/tmp and repository paths as outside the browser tool's configured workspace roots; browser DOM verified the journey. Remaining blocker is the inactive Twilio sending account, not the repaired LEAD_FORM_TOKEN. Next: reactivate/reconcile that Twilio account, then rerun a fresh controlled synthetic lead to prove automatic delivery and actual receipt. Retain the Facebook form-to-Sheets check for when the form exists. Task remains incomplete.
- 2026-10-16 — Gabriel cannot pay the suspended Twilio balance and approved direct Meta Cloud API for staging. Implemented PR https://github.com/move37-fun/quibo-app/pull/712 (eba92f7): restricted test recipient, template/session intake, authenticated incoming messages, STOP/START, delivery/read receipts and preserved history. Fixed the inherited consent-upsert index. 6,272 tests passed (44 existing skips; two workers with longer timeouts for local contention), lint/typecheck/build passed, local Cloudflare challenge/HMAC probes passed. Independent review clear. Setup and test steps: docs/meta-whatsapp-staging.md. PR is open, not merged/deployed; no Meta credentials configured and no Meta handset delivery proven. Next: set up Meta's free test sender, verify +33639980000, configure staging secrets/bindings and webhook subscription, then send an inbound handset message and rerun a fresh synthetic row. Keep production number migration and returning-customer SMS separate. Task remains incomplete until actual receipt/link proof; Facebook form-to-Sheets still awaits the form.
- 2026-10-16 — PR 712 head 48369bf passes GitHub checks; unmerged/undeployed. Meta test sender +15556485608 / phone ID 1162597370267284 / messaging account 2232799234125287 has +33639980000 verified. Created employee system user Quibo staging test (61595617433910), read-back verified: Move37 app Test app; test WhatsApp phone view + Messages; test messaging templates view. Existing Supabase webhook unchanged. Token request 39104419939202568 needs ANOTHER Allen Living admin's approval (expires in 7 days), scopes whatsapp_business_messaging + whatsapp_business_management, 60-day token. No token issued/message sent; webhook override and deployment pending.

