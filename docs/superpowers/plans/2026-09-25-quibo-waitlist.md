# Quibo Waitlist Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (- [ ]) syntax for tracking.

**Goal:** Make the waitlist the homepage in both environments, restrict production to waitlist and staff access, save leads with a durable 50% launch offer, and provide a controlled WhatsApp invitation path for launch.

**Architecture:** A separate waitlist calculator and capture endpoint reuse the current pure estimate engine and lead store without editing the existing calculator form. Production route gating and the homepage selection are environment driven. Waitlist entitlement, launch price, invitation claims, and token refresh are server-owned; staff initiate sends only after the launch gates open.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript, Tailwind v4, Base UI/shadcn, Supabase/Postgres, Cloudflare Workers/OpenNext Edge middleware, Vitest, Playwright, Twilio WhatsApp.

**Spec:** docs/superpowers/specs/2026-09-25-quibo-waitlist-design.md

## Global Constraints

- Existing components/Calculator.tsx and components/calculator/steps/CaptureStep.tsx remain unchanged; /calculator keeps their current behaviour on staging.
- The first question is average monthly pay received in the bank after CIS, for one month. Store it in leads.declared_monthly_pay; never put it or an estimate in a URL.
- The offer is exactly 50% of the future launch price. The base price is unset before launch. No current £49/£99 price may be used as a fallback for a waitlist lead.
- New and repeat waitlist submissions send no WhatsApp, SMS, or email and return no token, URL, masked mobile, or existence flag. Provisioned tokens are blocked on production until launch.
- Production waitlist mode permits /, /privacy, /cookie-policy, staff login/admin, required callbacks, and assets. Staging keeps every existing route and the old homepage at /calculator.
- A launched invitation uses an approved WhatsApp template and honours stored STOP/suppression. A transport outcome that might have sent remains held for manual review, never automatically retried.
- Use British English in UI and prose, American English in owned identifiers, and no em dash in user-facing copy. Keep middleware.ts on Edge for OpenNext.
- A request containing a pre-existing email must never overwrite that lead's stored mobile or identity fields.

## File Map and Interfaces

| Unit | Files | Responsibility |
| --- | --- | --- |
| Membership | supabase/migrations/20260925120000_waitlist_leads.sql, lib/waitlist/store.ts, lib/leads/store.ts | Durable unique membership, offer and invitation state; narrow server-only readers and atomic claims |
| Capture | lib/waitlist/enroll.ts, app/api/waitlist/route.ts, config/waitlist.ts, config/consent-statements.ts | Validate, save and provision without sending or leaking a credential |
| Landing | components/waitlist/WaitlistCalculator.tsx, WaitlistCapture.tsx, WaitlistLanding.tsx, app/page.tsx, app/calculator/page.tsx, components/site/CalculatorHome.tsx | Separate waitlist UI; old calculator home preserved |
| Access | middleware.ts, app/robots.ts, app/sitemap.ts, wrangler.jsonc, lib/env.ts | Production-only route gate, staging availability, launch switches |
| Measurement | lib/waitlist/analytics.ts, lib/analytics/track.ts, app/privacy/page.tsx, app/cookie-policy/page.tsx | Unique first-party event and consent-gated Meta server conversion |
| Price | config/billing.ts, lib/billing/waitlist-price.ts, lib/billing/mandate.ts, components/upload/NextStepsPanel.tsx | Resolve and display the stored discounted mandate amount |
| Invitation | lib/waitlist/launch.ts, lib/whatsapp/intake-send.ts, lib/cis-documents/store.ts | Staff-triggered batch, safe token refresh, WhatsApp send and status recording |
| Staff | app/admin/waitlist/page.tsx, components/admin/WaitlistLaunch.tsx, app/api/admin/waitlist/send/route.ts, app/api/admin/waitlist/review/route.ts | Readiness, counts, bounded sends and audited manual resolution |

The design spec requires both a generic repeat-email response and a unique Meta Lead conversion. A browser Pixel event cannot satisfy both because a new-membership flag would reveal whether the email was already on file. This plan records the unique conversion on the server and sends Meta's Lead event through the Conversions API only when the submitted browser has granted ads consent and a first-party Meta browser ID exists. The response stays generic. The Meta access token is a deployment secret; without it the first-party event still records the conversion and the admin/readiness view reports Meta measurement unavailable. This is a privacy-preserving refinement of the spec's Pixel wording, for approval with this plan. Meta's [official Business SDK example](https://github.com/facebook/facebook-nodejs-business-sdk/blob/main/README.md) documents server-side website events.

## Review Focus

1. Case variants and PostgREST wildcard characters in an email must not select another lead or reveal stored contact details; Task 2 tests this.
2. Two simultaneous submissions of one new email must yield one waitlist membership and one conversion; Tasks 1 and 2 test the partial unique index and conflict path.
3. A revoked token must remain revoked; expiry may be refreshed, but explicit revocation holds the launch send for staff; Task 7 tests both states.
4. Twilio success followed by a database write failure must leave the invitation held, with no automatic duplicate send; Task 7 tests it.
5. An unset/invalid launch price or a waitlist lead with an existing paid cohort must never get a current band price; Task 6 tests both.

---

### Task 1: Add waitlist membership and invitation persistence

**Files:**
- Create: supabase/migrations/20260925120000_waitlist_leads.sql
- Create: lib/waitlist/store.ts
- Create: lib/waitlist/store.test.ts
- Modify: lib/leads/store.ts

**Interfaces:**
- Produces: WaitlistStore.enrollExisting(leadId, noticeVersion): Promise<boolean>, offerFor(leadId): Promise<{ kind: "none" } | { kind: "member"; percent: 50 } | { kind: "error" }>, claimBatch(limit): Promise<WaitlistCandidate[]>, markSent(leadId, sid): Promise<boolean>, markHeld(leadId, reason): Promise<void>, releaseForRetry(leadId): Promise<boolean>, confirmSentAfterReview(leadId, sid): Promise<boolean>, summary(): Promise<WaitlistSummary>. WaitlistCandidate has id, stored name, mobile, email, declaredMonthlyPay and noticeVersion, with no token. WaitlistSummary has pending, sending, sent and held counts. A read error is distinct from no offer so billing cannot silently fall back to current bands.
- Produces: optional waitlist fields on Lead used by LeadStore.save for new rows.
- Consumes: getServiceSupabase() and the existing LeadStore.save/findLeadByEmail contract.

- [ ] **Step 1: Write the failing store tests.** Cover new-row fields, atomic first enrolment, repeated enrolment, mixed-case concurrent email conflict, only pending rows claimed, and the sent/held transitions. Assert markSent and markHeld only change a sending row, and only a deliberate reviewed action returns held to pending. Use the existing Supabase-store test harness; do not simulate uniqueness only in TypeScript.

~~~ts
expect(await store.enrollExisting("lead_1", "waitlist-2026-09-v1")).toBe(true);
expect(await store.enrollExisting("lead_1", "waitlist-2026-09-v1")).toBe(false);
expect(await store.offerFor("lead_1")).toEqual({ kind: "member", percent: 50 });
expect(await store.claimBatch(20)).toHaveLength(1);
~~~

- [ ] **Step 2: Run the new test file.** Run: npm test -- lib/waitlist/store.test.ts. Expected: FAIL because the store and migration-backed fields do not exist.
- [ ] **Step 3: Add the migration and minimal store.** Add waitlist_joined_at, waitlist_notice_version, waitlist_discount_percent (CHECK = 50), waitlist_estimate_inputs JSONB, waitlist_invite_status (pending/sending/sent/held), waitlist_claimed_at, waitlist_sent_at, waitlist_message_sid, and waitlist_hold_reason. Add a partial unique index on lower(btrim(email)) where waitlist_joined_at is not null. Add a Postgres claim function using FOR UPDATE SKIP LOCKED and a bounded LIMIT; never select token values into admin summaries. No cron or elapsed lease automatically requeues sending/held rows.

~~~sql
create unique index leads_waitlist_email_unique
  on public.leads (lower(btrim(email)))
  where waitlist_joined_at is not null;
create or replace function public.claim_waitlist_launch_batch(p_limit integer)
returns setof public.leads language sql as $$
  update public.leads set waitlist_invite_status = 'sending',
    waitlist_claimed_at = now()
  where id in (
    select id from public.leads
    where waitlist_invite_status = 'pending'
    order by waitlist_joined_at
    limit greatest(1, least(p_limit, 20)) for update skip locked
  )
  returning *;
$$;
revoke all on function public.claim_waitlist_launch_batch(integer)
  from public, anon, authenticated;
grant execute on function public.claim_waitlist_launch_batch(integer)
  to service_role;
~~~

- [ ] **Step 4: Run the store tests and inspect SQL against the test Supabase project.** Expected: PASS; two case-variant claims cannot both become members. Preserve existing leads.status and cohort values.
- [ ] **Step 5: Commit.** Stage only these four files and commit: feat(waitlist): persist membership and invitation state.

### Task 2: Add silent waitlist capture

**Files:**
- Create: lib/waitlist/enroll.ts
- Create: lib/waitlist/enroll.test.ts
- Create: app/api/waitlist/route.ts
- Create: app/api/waitlist/route.test.ts
- Create: config/waitlist.ts
- Modify: lib/env.ts
- Modify: config/consent-statements.ts

**Interfaces:**
- Consumes: LeadStore.save/findLeadByEmail/nameFor/emailFor, WaitlistStore.enrollExisting, provisionCapturedLead, parsedMonthlyPay.
- Produces: parseWaitlistRequest(raw: unknown): WaitlistInput | null and enrollWaitlist(input: WaitlistInput): Promise<{ newMembership: boolean; leadId: string | null }>. WaitlistInput contains trimmed name/mobile/email, positive numeric monthlyPay, optional refinement values/ref, functional sessionId, analyticsGranted and optional bounded fbp. The route response is always 200 { ok: true } for a saved/repeat membership; this internal result never reaches the browser.

- [ ] **Step 1: Write failing route and orchestration tests.** New email saves all four values, assumed TAX_YEAR and 50% offer; repeat email uses stored name/mobile/monthly figure without changing an existing WhatsApp opt-out and sends nothing; wildcard-shaped emails cannot match another row; invalid or missing monthly pay gets 400; provisioning failure still acknowledges a saved lead; a unique-index conflict re-reads membership and returns the same body; closed signup mode gets 404. Production waitlist-only mode opens signup even if the separate homepage flag was accidentally omitted.

~~~ts
const first = await POST(new Request("http://localhost/api/waitlist", {
  method: "POST",
  body: JSON.stringify({ name: "Sam Smith", mobile: "07700900123",
    email: "sam@example.com", monthlyPay: "3,000" })
}));
const body = await first.json();
expect(body).toEqual({ ok: true });
expect(sendIntakeLink).not.toHaveBeenCalled();
expect(sendReturnLink).not.toHaveBeenCalled();
expect(JSON.stringify(body)).not.toContain("token");
~~~

- [ ] **Step 2: Run tests.** Run: npm test -- lib/waitlist/enroll.test.ts app/api/waitlist/route.test.ts. Expected: FAIL because the route does not exist.
- [ ] **Step 3: Implement the narrow capture path.** Define the two optional env keys in AppEnv and waitlistHomepageEnabled() as WAITLIST_ONLY_MODE || WAITLIST_HOME_ENABLED, then require it or return 404. Use server-owned CATCH_ALL_TRADE, TAX_YEAR, DEFAULT_TAX_REGION, consent=true on the requested signup action, and a versioned waitlist notice; export WAITLIST_WHATSAPP_NOTICE_VERSIONS containing that version for the sender. Require positive parsed monthly pay and the three identity fields. Save a new lead through LeadStore.save with waitlist columns, or atomically mark the existing lead; provision after the write using stored identity on the repeat branch. Preserve an existing whatsapp_opt_in=false. Never call the existing /api/leads handler, sendIntakeLink or sendReturnLink.

~~~ts
const validated = parseWaitlistRequest(await request.json());
if (!validated) return NextResponse.json(
  { ok: false, error: "Check your details." }, { status: 400 });
const outcome = await enrollWaitlist(validated);
if (!outcome.leadId) return NextResponse.json(
  { ok: false, error: "Please try again." }, { status: 503 });
return NextResponse.json({ ok: true }, { status: 200 });
~~~

- [ ] **Step 4: Run tests and inspect the response body for both branches.** Expected: PASS; same success status/body; no credential or masked mobile.
- [ ] **Step 5: Commit.** Commit: feat(waitlist): capture leads without immediate contact.

### Task 3: Build the separate landing and preserve the current calculator

**Files:**
- Create: components/waitlist/WaitlistCalculator.tsx
- Create: components/waitlist/WaitlistCapture.tsx
- Create: components/waitlist/WaitlistLanding.tsx
- Create: components/waitlist/WaitlistCalculator.test.tsx
- Create: app/calculator/page.tsx
- Create: components/site/CalculatorHome.tsx
- Modify: app/page.tsx
- Modify: app/page.test.tsx

**Interfaces:**
- Consumes: estimateFrom, the current calculator input schema and money parser, CATCH_ALL_TRADE, /api/waitlist.
- Produces: a dedicated input → estimate range → capture → acknowledgement flow; / remains waitlist while configured; /calculator renders the unchanged old homepage.

- [ ] **Step 1: Write failing UI tests.** Assert the exact after-CIS monthly question, range and caveat, all four required fields, 50%-of-future-price wording, no countdown/animation/fake count, a generic success state, and no /api/leads call or token navigation. Assert /calculator still mounts CalculatorSection. Check waitlist title, description, Open Graph metadata and canonical URL do not quote the old price.

~~~tsx
expect(screen.getByLabelText(/average monthly pay/i)).toBeRequired();
expect(screen.getByText(/50% off the launch price once pricing is announced/i)).toBeVisible();
expect(fetchMock).toHaveBeenCalledWith("/api/waitlist", expect.any(Object));
expect(window.location.pathname).not.toMatch(/upload|estimate/);
~~~

- [ ] **Step 2: Run the UI tests.** Run: npm test -- components/waitlist/WaitlistCalculator.test.tsx. Expected: FAIL because these components do not exist.
- [ ] **Step 3: Extract the old homepage renderer without editing Calculator or CaptureStep.** Move app/page.tsx's current JSX and constants into CalculatorHome, render it at /calculator, and make / select WaitlistLanding while waitlistHomepageEnabled() is true. Give each home the corresponding metadata, with the waitlist's offer and an absolute canonical on /. Build the waitlist form using existing semantic tokens and the same pure estimate inputs. Persist optional refinement inputs in waitlist_estimate_inputs so a refined signup estimate can be reproduced at /estimate/[token] after launch; the required first view remains one monthly question.

~~~tsx
return outcome.kind === "estimate"
  ? <WaitlistResult estimate={outcome} onContinue={() => setStep("capture")} />
  : <WaitlistGate kind={outcome.kind} />;
~~~

- [ ] **Step 4: Run UI tests and inspect desktop/mobile in a real browser.** Confirm keyboard labels, error focus, no layout overflow at 375px, and no motion/countdown. The current /calculator form must be visually and behaviourally unchanged.
- [ ] **Step 5: Commit.** Commit: feat(waitlist): add separate calculator landing.

### Task 4: Close production public routes while preserving staging and staff

**Files:**
- Modify: config/waitlist.ts
- Create: config/waitlist.test.ts
- Create: lib/waitlist/route-policy.ts
- Create: lib/waitlist/route-policy.test.ts
- Modify: middleware.ts
- Modify: lib/env.ts
- Modify: wrangler.jsonc
- Modify: app/robots.ts
- Modify: app/robots.test.ts
- Modify: app/sitemap.ts
- Modify: app/sitemap.test.ts

**Interfaces:**
- Produces: WAITLIST_ONLY_MODE and WAITLIST_HOME_ENABLED read from Worker env, waitlistHomepageEnabled() = either flag, routeDecision(path, method, mode): "pass" | "redirect" | "closed".
- Consumes: existing admin session refresh in middleware and readEnv.

- [ ] **Step 1: Write the route-matrix tests.** In production mode assert /estimate/token, /upload/token, /dashboard, /calculator, legacy /api/leads and /api/leads/from-lead-form are closed; /admin, /login, /auth/callback, /api/admin, /api/waitlist, /privacy, /cookie-policy, /robots.txt, /sitemap.xml, Open Graph image/static assets, /api/twilio/incoming, /api/twilio/status, /api/stripe/webhook, authenticated /api/internal and /_next pass. In staging mode every former route passes. Assert WAITLIST_ONLY_MODE alone forces the waitlist homepage, sitemap contains only / in production waitlist mode, and staging robots disallow all.

~~~ts
expect(routeDecision("/upload/secret", "GET", true)).toBe("redirect");
expect(routeDecision("/api/leads", "POST", true)).toBe("closed");
expect(routeDecision("/admin/leads", "GET", true)).toBe("pass");
expect(routeDecision("/upload/secret", "GET", false)).toBe("pass");
~~~

- [ ] **Step 2: Run the new tests.** Run: npm test -- config/waitlist.test.ts lib/waitlist/route-policy.test.ts. Expected: FAIL.
- [ ] **Step 3: Implement the allowlist at the top of Edge middleware.** Expand config.matcher to cover all app routes while exempting assets through routeDecision. Keep auth refresh only for allowed admin/login routes. Add WAITLIST_ONLY_MODE=true and WAITLIST_HOME_ENABLED=true to production vars; staging sets only WAITLIST_HOME_ENABLED=true. Both flags default false in local tests. Return 404 for closed APIs and a no-store redirect to / for closed pages. The admin login page remains reachable but unlinked publicly. Keep callback signature/secret checks in their route handlers.

~~~ts
const decision = routeDecision(request.nextUrl.pathname, request.method,
  waitlistOnlyMode());
if (decision === "closed") return new NextResponse("Not found", { status: 404 });
if (decision === "redirect") return NextResponse.redirect(
  new URL("/", request.url), { status: 307 });
~~~

- [ ] **Step 4: Run route tests plus a Worker preview probe for both flag states.** Assert an opaque token is blocked in production mode before any server component resolves it; customer API POSTs cannot bypass the gate through a different method.
- [ ] **Step 5: Commit.** Commit: feat(waitlist): restrict production routes.

### Task 5: Record one conversion and update notices

**Files:**
- Create: lib/waitlist/analytics.ts
- Create: lib/waitlist/analytics.test.ts
- Modify: lib/analytics/track.ts
- Modify: app/api/waitlist/route.ts
- Modify: lib/env.ts
- Modify: app/privacy/page.tsx
- Modify: app/cookie-policy/page.tsx
- Modify: docs/deployment.md

**Interfaces:**
- Consumes: internal newMembership from enrollWaitlist and browser-provided analyticsGranted plus bounded _fbp cookie value.
- Produces: validFbp(raw: unknown): raw is string, recordWaitlistJoined(input: { leadId: string; consentAnalytics: boolean; sessionId: string }): Promise<void> and sendMetaLead(input: { fbp: string; sourceUrl: string }): Promise<void>. A consent-gated Meta Conversions API Lead event requires META_CAPI_ACCESS_TOKEN and META_PIXEL_ID. The API response remains { ok: true }.

- [ ] **Step 1: Write failing tests.** New membership records once; repeat records neither event; denied/unanswered ads consent calls no Meta endpoint; a granted event carries only event_name, event_time, action_source, event_source_url=/, and fbp, with no identity, financial figure or token. A missing Meta credential preserves signup and first-party measurement.

~~~ts
expect(metaRequest.data[0].event_name).toBe("Lead");
expect(metaRequest.data[0].user_data).toEqual({ fbp: "fb.1.123.456" });
expect(JSON.stringify(metaRequest)).not.toMatch(/sam@example|07700|3000|estimate/);
~~~

- [ ] **Step 2: Run analytics tests.** Run: npm test -- lib/waitlist/analytics.test.ts. Expected: FAIL.
- [ ] **Step 3: Implement server-side measurement.** Pin the Graph endpoint to v26.0, use the existing Pixel ID as a separately configured runtime var, and add the access token as a Worker secret. Use a short timeout and a log containing no credential or personal data; analytics failure never rolls back a lead. The landing passes only the current consent choice and _fbp cookie. Update both policies and deployment steps, including the one-time WhatsApp purpose and STOP.

~~~ts
if (newMembership) {
  await recordWaitlistJoined({ leadId, sessionId,
    consentAnalytics: input.analyticsGranted });
  if (input.analyticsGranted && validFbp(input.fbp))
    await sendMetaLead({ fbp: input.fbp, sourceUrl: origin + "/" });
}
~~~

- [ ] **Step 4: Run analytics tests and policy link checks.** Expected: PASS; duplicate responses remain identical. Keep PageView governed by the existing MetaPixel consent provider.
- [ ] **Step 5: Commit.** Commit: feat(waitlist): measure unique signups.

### Task 6: Price the waitlist offer without touching current bands

**Files:**
- Create: lib/billing/waitlist-price.ts
- Create: lib/billing/waitlist-price.test.ts
- Modify: config/billing.ts
- Modify: lib/env.ts
- Modify: lib/billing/mandate.ts
- Modify: lib/billing/mandate.test.ts
- Modify: components/upload/NextStepsPanel.tsx
- Modify: components/upload/NextStepsPanel.test.tsx
- Modify: app/upload/[token]/questions/page.tsx
- Modify: app/upload/[token]/questions/page.test.tsx
- Modify: app/estimate/[token]/page.tsx
- Modify: app/estimate/[token]/page.test.tsx
- Modify: lib/estimate/declared-estimate.ts

**Interfaces:**
- Consumes: WaitlistStore.offerFor(leadId), configured WAITLIST_LAUNCH_PRICE_PENCE, existing feeToChargePence for nonmembers, saved payment amount for later displays.
- Produces: priceForLead(cohort, claimPence, offer, launchPrice): number | null; null means no mandate. The offer parameter is the tagged offerFor result, so a database read error also returns null. Existing cohorts still use current pricing. The token estimate page uses the persisted optional inputs for a waitlist lead.

- [ ] **Step 1: Write failing money and page tests.** A £99.01 launch price becomes £49.51; an unset/zero/invalid price refuses the waitlist mandate before Stripe is called even when cohort=test-2; a normal test-2 lead still uses the established band. Assert NextStepsPanel shows the waitlist amount and never £49/£99 to a waitlist lead, and the later estimate reproduces optional inputs.

~~~ts
expect(priceForLead("test-2", 500_000,
  { kind: "member", percent: 50 }, 9_901)).toBe(4_951);
expect(priceForLead("test-2", 500_000,
  { kind: "member", percent: 50 }, null)).toBeNull();
expect(priceForLead("test-2", 500_000,
  { kind: "error" }, 9_901)).toBeNull();
expect(priceForLead("test-2", 500_000,
  { kind: "none" }, null)).toBe(9_900);
~~~

- [ ] **Step 2: Run pricing tests.** Run: npm test -- lib/billing/waitlist-price.test.ts lib/billing/mandate.test.ts components/upload/NextStepsPanel.test.tsx. Expected: FAIL on the new cases.
- [ ] **Step 3: Add the fail-closed price branch.** Read offer server-side; resolve 50% from a positive integer-pence launch price with Math.ceil; reject before creating any Stripe object when it is absent. Persist the amount on the mandate, and display only that stored amount after card setup. Before card setup, show the configured discounted amount on waitlist next-steps copy. Do not change chargeFilingFee's stored-amount charging rule.

~~~ts
const amountPence = offer.kind === "error" ? null
  : offer.kind === "member"
    ? (launchPricePence === null ? null : Math.ceil(launchPricePence / 2))
    : feeToChargePence(cohort, claimPence);
if (amountPence === null) return { ok: false, error: "Price not announced." };
~~~

- [ ] **Step 4: Run money tests and inspect all reachable customer price displays.** Expected: PASS; the discounted number shown at authorisation equals payments.amount_pence.
- [ ] **Step 5: Commit.** Commit: feat(waitlist): enforce half-price launch offer.

### Task 7: Send launch links safely in bounded batches

**Files:**
- Create: lib/waitlist/launch.ts
- Create: lib/waitlist/launch.test.ts
- Modify: lib/waitlist/store.ts
- Modify: lib/cis-documents/store.ts
- Modify: lib/cis-documents/store.test.ts
- Modify: lib/whatsapp/intake-send.ts
- Create: lib/whatsapp/intake-send.test.ts
- Modify: lib/env.ts
- Modify: config/waitlist.ts

**Interfaces:**
- Consumes: WaitlistStore.claimBatch/markSent/markHeld, token-state reader, provisionCapturedLead, shared WhatsApp suppression/template sender.
- Produces: launchReadiness(): Promise<{ ready: boolean; reasons: string[] }>, usableTokenForLaunch(leadId): Promise<{ ok: true; value: string } | { ok: false; reason: string }>, and sendWaitlistBatch(limit): Promise<{ sent: number; held: number }>; no cron calls it. Source waitlist_launch selects WAITLIST_LAUNCH_TEMPLATE_SID with first name and estimate URL only. The shared sender's success result gains messageSid: string so the batch can record the confirmed Twilio send.

- [ ] **Step 1: Write failing batch tests.** Closed public launch mode, missing price, missing approved UTILITY template, unknown notice version, STOP, missing phone, explicit token revocation, token-read failure, and already sent rows result in no Twilio call. Expired token refreshes before send. Two concurrent claims cannot select the same lead. A Twilio success followed by markSent failure remains sending/held and is never auto-retried. No raw token/link appears in log or audit arguments.

~~~ts
const result = await sendWaitlistBatch(20);
expect(result).toEqual({ sent: 1, held: 0 });
expect(sendIntakeLink).toHaveBeenCalledWith(expect.objectContaining({
  source: "waitlist_launch",
  link: expect.stringMatching(/\/estimate\/[A-Za-z0-9_-]+$/)
}));
~~~

- [ ] **Step 2: Run batch tests.** Run: npm test -- lib/waitlist/launch.test.ts lib/whatsapp/intake-send.test.ts. Expected: FAIL.
- [ ] **Step 3: Implement the launch service.** Require WAITLIST_ONLY_MODE=false, WAITLIST_HOME_ENABLED=false, a valid launch price and a Twilio-confirmed approved UTILITY template before claiming. Read latest token state separately: active uses the same token, expired/missing mints, revoked or read-error holds. Ensure account exists from stored identity. Extend the shared sender source and keep its template, notice and STOP gates; return SID on confirmed send. Mark sent only after Twilio confirms it; any ambiguous failure becomes held for staff, not an automatic retry. Bound each request to 20 leads.

~~~ts
for (const lead of await store.claimBatch(Math.min(limit, 20))) {
  if (!WAITLIST_WHATSAPP_NOTICE_VERSIONS.has(lead.noticeVersion)) {
    await store.markHeld(lead.id, "notice_not_recognized"); continue;
  }
  if (!lead.mobile) { await store.markHeld(lead.id, "missing_mobile"); continue; }
  const token = await usableTokenForLaunch(lead.id);
  if (!token.ok) { await store.markHeld(lead.id, token.reason); continue; }
  const link = estimateLinkFor(token.value);
  if (!link) { await store.markHeld(lead.id, "missing_base_url"); continue; }
  const sent = await sendIntakeLink({
    leadId: lead.id, mobile: lead.mobile, name: lead.name,
    declaredMonthlyPay: String(lead.declaredMonthlyPay ?? ""),
    link,
    source: "waitlist_launch", whatsappNamedInConsent: true
  });
  if (sent.messageSent && sent.messageSid)
    await store.markSent(lead.id, sent.messageSid);
  else await store.markHeld(lead.id, "send_unconfirmed");
}
~~~

- [ ] **Step 4: Run batch tests with fake concurrent workers and inspect audit records.** Expected: PASS; no duplicate send on a second run or uncertain result.
- [ ] **Step 5: Commit.** Commit: feat(waitlist): add controlled launch invitations.

### Task 8: Give staff an audited launch control

**Files:**
- Create: app/admin/waitlist/page.tsx
- Create: components/admin/WaitlistLaunch.tsx
- Create: components/admin/WaitlistLaunch.test.tsx
- Create: app/api/admin/waitlist/send/route.ts
- Create: app/api/admin/waitlist/send/route.test.ts
- Create: app/api/admin/waitlist/review/route.ts
- Create: app/api/admin/waitlist/review/route.test.ts
- Modify: app/admin/page.tsx
- Modify: lib/admin/audit.ts
- Create: supabase/migrations/20260925123000_waitlist_audit_vocabulary.sql

**Interfaces:**
- Consumes: requireAdmin/requireAdminApi, WaitlistStore.summary, launchReadiness, sendWaitlistBatch, logAdminAction.
- Produces: staff-only counts/readiness and POST /api/admin/waitlist/send, a single bounded batch per click.

- [ ] **Step 1: Write failing admin tests.** Unauthenticated request 403, disabled launch 409, authenticated click calls one bounded batch and audits the actor/counts, UI disables send until every readiness condition passes and explains each missing condition. The admin page lists sending and held cases for manual resolution without displaying token values; absent Meta measurement credentials show a warning but do not control invitation readiness. A reviewed retry requires an explicit staff action and audit; a confirmed Twilio SID marks a delivered uncertain row sent rather than resending it.

~~~ts
expect(response.status).toBe(409);
expect(sendWaitlistBatch).not.toHaveBeenCalled();
expect(screen.getByRole("button", { name: /send next batch/i })).toBeDisabled();
~~~

- [ ] **Step 2: Run admin tests.** Run: npm test -- app/api/admin/waitlist/send/route.test.ts components/admin/WaitlistLaunch.test.tsx. Expected: FAIL.
- [ ] **Step 3: Implement the page and endpoints.** Reuse requireAdminApi and the existing audit writer; add waitlist_launch_batch and waitlist_invite_reviewed to the audit vocabulary. Show pending/sending/sent/held counts and a 20-lead action only when public token access, price, and approved template are ready. Show whether Meta conversion measurement is configured. A separate reviewed action either records a verified Twilio SID as sent or moves a held row to pending after staff confirm no message went out. Do not add a cron or trigger on deploy.

~~~ts
const gate = await requireAdminApi();
if (!gate.ok) return gate.response;
if (!(await launchReadiness()).ready) return NextResponse.json(
  { error: "launch_not_ready" }, { status: 409 });
const result = await sendWaitlistBatch(20);
await logAdminAction({ action: "waitlist_launch_batch", actor: gate.session.profile,
  subjectType: "lead", subjectId: null, metadata: result });
~~~

- [ ] **Step 4: Run admin tests and inspect production-mode route access.** Expected: PASS; staff access succeeds, visitors cannot call the endpoint, no link is exposed in the UI or audit.
- [ ] **Step 5: Commit.** Commit: feat(waitlist): add staff launch console.

### Task 9: Verify and prepare the two-environment release

**Files:**
- Create: e2e/waitlist.e2e.ts
- Modify: docs/deployment.md
- Modify: docs/superpowers/specs/2026-09-25-quibo-waitlist-design.md only to record the approved server-side Meta conversion refinement

**Interfaces:** Validates all previous tasks together; produces a deployment sequence with no message sent before launch.

- [ ] **Step 1: Add a focused browser journey test.** At mobile and desktop widths, enter monthly pay, see a range, submit all four fields, see generic acknowledgement, and assert no network call to legacy capture or Twilio-facing APIs and no token in URL/DOM/storage.

~~~ts
await page.getByLabel(/average monthly pay/i).fill("3000");
await page.getByRole("button", { name: /see my estimate/i }).click();
await expect(page.getByText(/estimate/i)).toBeVisible();
await expect(page).not.toHaveURL(/\/(estimate|upload)\//);
~~~

- [ ] **Step 2: Run full checks.** Run npm test, npm run lint, npm run typecheck, npm run build, and npm run test:e2e; each must exit 0. Start npm run preview, probe the Worker routes, then stop it cleanly. Stop on any failure and fix the cause before committing.
- [ ] **Step 3: Apply the migrations to the test Supabase project first and probe staging.** Run npx supabase link --project-ref jrfyfzmvrepjnlefimwm followed by npm run db:push, then npm run deploy:staging. Check the migration history, signup row/offer/notice, no immediate message, retained /calculator and token routes, and the staging noindex rule. Then link symmsokstcriudmhjdna and run npm run db:push before npm run deploy:production. Never use the read-only supabase-live MCP for writes.
- [ ] **Step 4: Probe production waitlist mode before turning ads on.** Check /, privacy/cookie pages, blocked /calculator, /estimate, /upload, /dashboard, legacy capture APIs, staff login/admin, and required webhooks. Confirm launch price and launch-send flags remain unset/closed and that no WhatsApp was sent. Verify Meta CAPI secret and an approved template separately before campaign conversion reporting or later launch.
- [ ] **Step 5: Update release notes and commit only after the gates pass.** Commit: test(waitlist): verify launch and environment gates. Open a PR against develop with the spec, plan, test evidence and outstanding external launch prerequisites. Do not send any invitations or flip launch controls as part of the waitlist deployment.

## Launch Operations After Product Readiness

1. Set a reviewed positive WAITLIST_LAUNCH_PRICE_PENCE and configure the approved WAITLIST_LAUNCH_TEMPLATE_SID in the correct environment. Verify the same amount is shown at card setup and stored on the mandate.
2. Deploy with WAITLIST_ONLY_MODE=false and WAITLIST_HOME_ENABLED=false. Check a staff test token can open /estimate and proceed; / becomes the existing public calculator and /api/waitlist closes.
3. Open /admin/waitlist and send one small batch. Confirm Twilio receipt, database status, STOP suppression and the customer's journey before continuing in batches of at most 20.
4. Review held/uncertain results in Twilio and the admin log before any manual retry. Do not reset sending rows automatically.
