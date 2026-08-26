# Magic-link signup — the 17 Aug 2026 probe record

Whether ten people can sign up at once and actually receive their link. This is the front
door of the whole funnel: signup is magic-link first, so if the email does not arrive the
lead is lost at step one.

**Verdict, measured 17 Aug 2026: CONDITIONAL GO.** Volume is fine, with more headroom than
feared. Deliverability is half broken — **Gmail inbox, Outlook junk** — and the cause is not
what the task assumed, nor what was first reported.

Companion docs: [facebook-batch-readiness.md](facebook-batch-readiness.md) for the batch
go/no-go this gates, [production-rehearsal.md](production-rehearsal.md) for the end-to-end
journey.

## Why this file exists

This record lived in the note of the Things task "Prove a magic-link signup email arrives for
ten people at once" (`UbuTmXVgqD3kSqr9uGEzz1`). That note **hit the Things write cap and was
silently truncated**, ending mid-sentence at `all 14 auth.users rows are STILL PRESENT with
their original timestamps`. The write still reported success, so nothing warned anyone.

It is the **fourth** casualty of that cap and the first found deliberately rather than by
accident — a sweep of all 1,583 note bodies in the database on 24 Aug 2026, run because the
first three were each spotted only because someone happened to be editing them. The other
three are recorded in [facebook-batch-readiness.md](facebook-batch-readiness.md),
[billing-pricing-decisions.md](billing-pricing-decisions.md) and
[stripe-go-live.md](stripe-go-live.md).

**The cap is ~10,000 CHARACTERS, not ~10,000 URL-encoded bytes** — the sweep settled a
question the earlier rescues had guessed at, and guessed wrong. See
[the corrected rule](#the-measurement-rule-corrected) at the end.

**The exact lost wording is NOT recoverable and is not guessed at here.** What was lost was
the tail of §7, the cleanup status — and the *facts* it was reporting are recoverable in full
from the sibling task that owned that cleanup (`JNhGmHgZV55JiipQ6KqjMP`, intact), so §7 below
is restored from that rather than invented. The truncation did real damage in the meantime:
it left a **wrong state in circulation**, which §7 corrects.

## The question, as filed 14 Aug 2026

Signup is magic-link first: the Google button stays dark until the Google auth consoles are
enabled, so until then the emailed link is the **only** way into an account. The first
campaign already lost 29 of 30 leads after the click, so this is the exact failure shape not
to repeat.

Two separate risks, and the second was the quiet one:

1. **Deliverability.** Our own domain was landing in junk on Gmail and Hotmail, which is most
   of the audience. If Supabase auth mail is sent from a Quibo-domain sender, it inherits that
   reputation.
2. **Rate limit.** Supabase's built-in email service is rate limited per hour and the default
   is low — far below "ten people sign up in an afternoon". When the limit is hit, sends
   **fail rather than queue**, so the tenth signup gets no link and no error the customer can
   act on.

**Method.** Fired `POST /auth/v1/otp` exactly as `components/auth/SignupForm.tsx` does (anon
key, `create_user` true), then read the received messages' raw headers. Real send path, real
inboxes, not a mock.

## 1. Ten at once: GO

Production (quibo-live): **12 of 12 accepted** (HTTP 200) in 12 seconds, 12 `auth.users` rows
with `confirmation_sent_at` set, **12 of 12 delivered**. Staging identical.

## 2. The rate limit differs per project — read it, do not infer it

```
quibo-test (staging):     30/hour  — MEASURED, by driving it to its 429
quibo-live (production): 100/hour  — READ off Auth → Rate Limits, 17 Aug
```

So a batch of ten leaves 90 spare for resends on production. The limit is **project-wide** —
shared with staff `/admin` logins and existing-customer sign-ins — but at that size the pool
is roomy.

Staging's ceiling was measured by firing until it refused: 29 consecutive sends, then,
identically for every further attempt,

```
429 {"code":429,"error_code":"over_email_send_rate_limit","msg":"email rate limit exceeded"}
```

29 rather than 30 because an unrelated sign-in link 92 seconds earlier consumed one.

> ⚠️ **Correction, and the mistake is the useful part.** 30/hour was first recorded for
> **production** too, inferred from staging on the grounds of "same GoTrue v2.195.0, same
> `/auth/v1/settings` shape, so 30 is the strong inference". That was **wrong by 3×**.
> `rate_limit_email_sent` is per-project configuration; identical software and identical
> settings output tell you nothing about it. **Read the dashboard per project.**

## 3. Deliverability: Gmail inbox, Outlook junk

Measured on Gabriel's own consumer addresses. Sent from production 13:32 UTC to
`gabriel.gueringg@gmail.com` (→ **inbox**) and `gabriel.gueringg@outlook.com` (→ **junk**).
Consumer mailboxes on unrelated tenancies, so unlike the earlier move37.fun test these are
uncontaminated and this is the real measurement.

### Authentication is perfect on both. It is not the problem.

Identical all-pass on each, from the raw headers:

```
spf=pass    (149.72.123.24, smtp.mailfrom=em1602.quibo.co.uk)
dkim=pass   (header.d=quibo.co.uk, s=s1) + a second dkim=pass d=sendgrid.info
dmarc=pass  (header.from=quibo.co.uk)
```

Outlook additionally gave `compauth=pass reason=100` and `BCL:0` — its strongest
authentication verdict and its best bulk-complaint score. **It junked us anyway.**

### ⚠️ Retraction — an SPF weakness was reported that does not exist

An earlier version of this record said SPF is "Google only, NO SendGrid include… no SPF safety
net". True of the **apex** record, **wrong as a concern**, and anyone acting on it would have
"fixed" a correctly-configured domain. SendGrid's envelope-from is
`bounces+…@em1602.quibo.co.uk` and SPF passes on **that subdomain**; DMARC then passes by
relaxed alignment plus the aligned DKIM `d=quibo.co.uk`. Standard, correct SendGrid Domain
Authentication. `em1602` was missed only because the search brute-forced
`em1`/`em2`/`em123`/`em1234`/`em5187`.

**Disregard that item. Do NOT add SendGrid to the apex SPF record.**

### Why Outlook junked it: content and reputation, scored explicitly

```
X-MS-Exchange-Organization-SCL: 5              ← Spam Confidence Level 5 = spam
X-Microsoft-Antispam-Mailbox-Delivery: … dest:J; OFR:SpamFilterAuthJ; … RF:JunkEmail;
```

Microsoft authenticated us fully, then its **content** filter scored the message as spam. The
shape is the reason:

- **HTML-only.** No `text/plain` alternative at all (single MIME part).
- 1,368 bytes of HTML carrying **123 characters** of visible text.
- **Exactly one link**, pointing at the shared redirector `u111324503.ct.sendgrid.net` — not
  a Quibo domain.
- No `List-Unsubscribe`, no `Feedback-ID`.

To a filter that is a textbook credential-phishing signature: almost no text, one obfuscated
redirect, stated purpose "click here to confirm your account". quibo.co.uk also has no sending
history with Microsoft, which is reputation-first for unknown domains. (The Outlook copy's
link host reads `safelinks.protection.outlook.com` because Defender rewrapped the original
URL — not a second problem.)

### Fixes, ranked by leverage — all four filed as their own tasks

1. **Link branding** in SendGrid, so clicks come from e.g. `link.quibo.co.uk`
   (`VMGBbdo3iN53wVteAu4yRK`). Highest leverage: the single link **is** the payload and a
   shared redirector is the most suspicious element present.
2. **Give the email real content**, i.e. build the missing confirmation template
   (`6ZZ98ivZHDtcxjSKJX2zZa`, §6 below). Fixes "123 characters of text" and the absent
   `text/plain` part directly.
3. **Microsoft SNDS + JMRP** (free) — `Nh7wGbwpsF8EvPVQ4iR5QU`. The only way to see or
   influence Outlook reputation. We would never have learned about this junking without a
   human checking a junk folder.
4. **DMARC `rua`** — `BvBX8cRD4oT1tMEBRfLEdr`. **Present since 18 Aug 2026, and reports are
   arriving** — `p=none` did **not** cause the junking (`dmarc=pass`), so this was always
   visibility now and possible enforcement later, never the deliverability fix. ⚠️ This
   bullet said "still absent, so no reporting anywhere" for eight days after it stopped
   being true; the wrong direction to be stale in, because it invites re-adding a `rua`
   that already exists and a **second** `_dmarc` TXT voids DMARC entirely. Verified
   authoritatively (`joaquin.ns.cloudflare.com`, 26 Aug 2026), exactly one record:

   ```
   _dmarc.quibo.co.uk. 300 IN TXT "v=DMARC1; p=none; rua=mailto:hello@quibo.co.uk;"
   ```

   **Receipt is confirmed, so the "the address is the suspect" check is closed:** four
   aggregate reports have landed in `hello@quibo.co.uk` — google.com on 18, 21 and 24 Aug
   (not daily; Google reports only on days it saw our mail) and protection.outlook.com on
   20 Aug covering 18 Aug. Both receivers that matter are reporting.

   **What is still NOT delivered is the reading, and that is the whole point of the task.**
   Each report is a `.xml.gz` attachment arriving beside real customer mail in the support
   inbox; two of the four were still unread at 26 Aug, and the Gmail connector exposes an
   attachment id but no download, so an agent cannot open them either. A dedicated
   analyser address is going on the `rua` list. Postmark DMARC Digests was chosen, and the
   record is **applied and verified live** as of 26 Aug 2026:

   ```
   v=DMARC1; p=none; pct=100; rua=mailto:re+fd5skrion9z@dmarc.postmarkapp.com; sp=none; aspf=r;
   ```

   Verified identical on **both** authoritative nameservers (`joaquin` and `maya`) **and**
   both `1.1.1.1` and `8.8.8.8`, so it had already propagated. **Exactly one `_dmarc` TXT
   record**, so the two-record trap was avoided. Sending config confirmed untouched: apex
   SPF, the `s1` DKIM CNAME and the `em1602` SPF all intact.

   ⚠️ **DNS is verified; delivery to Postmark is NOT yet proven, and those are different
   claims.** This is the same shape as a Worker secret that is listed by name but empty —
   the record is provably correct, and the **first digest is the first evidence the pipeline
   works end to end**. Receivers batch per UTC day, so the first reports under the new
   address are due 27-28 Aug. If none has arrived by 29 Aug, suspect the Postmark side, not
   the DNS.

   **Nothing needs adding on our side for an external destination:** the
   `<our-domain>._report._dmarc.<their-domain>` authorisation record is published by the
   *analyser*, and `quibo.co.uk._report._dmarc.dmarc.postmarkapp.com` already answers
   `v=DMARC1;` through Postmark's wildcard. Do **not** use Cloudflare's DMARC Management for
   this — it rides on Email Routing, which adds MX at the apex, and Google Workspace owns
   those.

   ⚠️ **Two things about that record are worth knowing before anyone reads it as a no-op.**

   **It REPLACED `hello@quibo.co.uk` rather than appending to it** — `rua` takes a
   comma-separated list, and this record carries one entry, so the Quibo-side copy has
   stopped, and the external-destination record above is now **load-bearing** where it was
   previously irrelevant: with no in-domain address left, if Postmark ever drops that
   authorisation, reporting stops **silently**.
   That is a genuine trade, not an oversight: it fixes the actual complaint (zips landing
   beside customer support mail) at the cost of any fallback, so if the Postmark account
   ever lapses we go blind **and nothing tells us**, which is precisely the failure this
   task exists to end. Keeping both is one line and costs only the clutter —
   `rua=mailto:hello@quibo.co.uk,mailto:re+fd5skrion9z@dmarc.postmarkapp.com;` — and the
   tidier long-run answer is a dedicated `dmarc@quibo.co.uk` alias rather than dropping the
   in-domain copy altogether. TTL is 300, so reversing either way takes five minutes.

   **`pct=100`, `aspf=r` and `sp=none` change nothing today — they spell out the defaults
   the bare record was already taking.** But `sp=none` stops being a no-op at step 3: it is
   now **explicit**, so moving `p=` to `quarantine` will **not** carry subdomains with it,
   where previously they inherited whatever `p=` said. Anyone doing step 3 will otherwise
   believe they enforced the whole domain and have enforced only the apex. In practice no
   Quibo mail has a header-From at a subdomain — DMARC keys off the header From, not
   SendGrid's `em1602` envelope — so this leaves subdomains spoofable after enforcement
   rather than breaking a live stream. Set `sp=` deliberately when `p=` moves.

   **Stick to `rua`; never add `ruf`.** Aggregate reports carry sending IPs, counts and
   auth results only, which is why an analyser here processes no customer personal data
   and `config/subprocessors.ts` and `/privacy` are unaffected. Failure reports carry
   recipient addresses and message detail, and would change that answer.

   **Only two streams can send as this domain, so step 2 is narrower than filed.** A DNS
   sweep on 26 Aug found DKIM selectors `google`, `s1` and `s2` and nothing else: Google
   Workspace (apex `include:_spf.google.com`) and SendGrid (`em1602.quibo.co.uk` →
   `u111324503.wl004.sendgrid.net`, `v=spf1 include:sendgrid.net ~all`). The apex
   `twilio-domain-verification` TXT is a bare ownership token with **no** MX, SPF or DKIM
   beside it, so there is no Twilio email stream to align — the reports should confirm
   this rather than being read as if a third stream were missing. There is also still no
   `link.quibo.co.uk`, so link branding (item 1) remains undone, and no `sp=`, so
   subdomains inherit `p=none` — set `sp=` explicitly whenever `p=` moves.

### The operational mitigation for the batch of ten — already built, no code needed

A junked email still **creates the account** (only a 429 skips row creation), so the profile
exists and an operator can mint a single-use sign-in link for that customer and send it over
WhatsApp — the channel these leads actually use. `createLoginLink(profileId)` in
`lib/admin/admins.ts` is keyed by profile ID and works for **any** existing profile, not just
admins; its own header describes exactly this case ("a profile whose login email never
arrived"). Needs `ADMIN_DASHBOARD_ENABLED`, is fail-closed on audit, and the link lives for
`mailer_otp_exp` (1h default).

**Recoverable by hand in a supervised batch of ten — NOT recoverable at scale.**

## 4. The real bug this found — fixed and CI-green, PR #316

The filed worry — "the tenth signup gets no link and no error the customer can act on" — was
confirmed and **worse**: on a 429 both forms showed "Could not send the link. Check the
address and try again." The address is fine, and retrying cannot work for up to an hour, so we
told the customer to retry-loop and implied their own address was at fault. A 429 also creates
**no** `auth.users` row, so they had no account either.

**Fix:** [PR #316](https://github.com/move37-fun/quibo-app/pull/316) — `fix(auth): give the
email rate limit its own copy on both magic-link forms`. New pure, tested
`lib/auth/otp-error.ts` maps any 429 to blameless copy, keeping check-the-address for genuine
failures. **Both** forms, because the limit is per project: a batch of customer signups can
lock a staff member out of `/login`. No limiter added, no enumeration change.

**Still not fixed, deliberately out of scope:** no resend affordance on either form — the
success state is a terminal "Check your email" card. Filed as `RwM9pB1a3vqRqjrVYKknAU`.

## 5. Three side findings

1. **Google is already enabled in Supabase on both projects** — `/auth/v1/settings` returns
   `"google": true` on test **and** live, contradicting the premise that magic link is the
   only way in. Bears on `5B7E5zqNg9pFYKjEPbETdk`. Provider-enabled is **not** proof the
   Google Cloud OAuth client works end-to-end, but its Supabase step appears done.
2. **No customer had ever self-signed-up on production.** Before this probe quibo-live had 5
   `auth.users`, all staff, newest 29 Jul — while `/signup` went live 14 Aug. Three days of a
   working front door, zero accounts.
3. **`handle_new_user` works on self-signup:** every production row got a `profiles` row with
   role `user`.

## 6. The one email every new customer gets is the only one we never branded

A **new** user gets Supabase's **default** template ("Confirm your email address" / "Follow
the link below to confirm this email address and finish signing up"). An **existing** user
gets the branded "Your Quibo sign-in link".

**Why, verified in the repo:** `scripts/push-email-templates.mjs` pushes exactly four —
`magic_link`, `invite`, `email_change`, `reauthentication` — and `emails/` holds exactly those
four sources. Nothing sets `mailer_subjects_confirmation` /
`mailer_templates_confirmation_content`. That set was written when accounts came only from a
staff invite, so "confirm your signup" was an email nobody could receive. Self-serve `/signup`
shipped 14 Aug 2026 and started using the one template we never wrote.

**So it is a small build, not a re-push** — running `npm run push:email-templates` today
changes nothing here. Tracked as `6ZZ98ivZHDtcxjSKJX2zZa`.

## 7. Cleanup — and what the truncation left behind

**This is the section the cap ate, and the surviving half was actively misleading.** The note
was left ending at "Production is NOT [clean]: reported deleted on 17 Aug, but verified the
same day that all 14 `auth.users` rows are STILL PRESENT with their original timestamps" — so
anyone reading it since 18 Aug 2026 would conclude that production still carries 14 stray
probe accounts.

**It does not.** Restored from the sibling task that owned this cleanup
(`JNhGmHgZV55JiipQ6KqjMP`, "Delete the 14 magic-link probe rows on quibo-live and confirm its
email rate limit", completed and intact):

- **All 14 probe rows are gone.** Final state verified against quibo-live rather than assumed:
  `select count(*) from auth.users` → **5**, probe rows remaining → **0**. The five are the
  original staff, each role `admin` with its `profiles` row intact, newest 2026-07-29 —
  exactly the pre-probe state. Staging is clean too (quibo-test back to its original 5).
- **It took three attempts, and the route is the lesson:**
  1. **SQL editor** (`delete from auth.users where …`) — **does not work.** It removed the
     cascading `public.profiles` rows and left every `auth.users` row intact, so it reported
     success while deleting the wrong half. `auth` is not an ordinary writable table;
     `profiles` is. A future cleanup that uses the SQL editor and then checks only `profiles`
     will look done and will not be.
  2. **Auth → Users UI** — works, but one row per confirm.
  3. The reliable one-pass route next time is the **admin API**: `GET /auth/v1/admin/users` to
     resolve ids, then `DELETE /auth/v1/admin/users/{id}` with the service-role key. If
     scripting it, match an explicit **literal list** of addresses, never a `LIKE` pattern, so
     it cannot reach a staff or customer account even pointed at the wrong project.
- **The habit that caught it:** the deletion was reported complete three times, and a one-line
  count query disproved the first two. **Check the count, not the action.**

So the only thing genuinely lost was this section's own wording. No finding and no decision
went with it.

## The measurement rule, corrected

The earlier rescues recorded the cap as "roughly 10,000 **URL-encoded bytes**", on the
reasoning that writes go through the Things URL scheme and an em dash costs 9 bytes as
`%E2%80%94`. **The 24 Aug 2026 sweep falsified that**, by measuring every note in the database
rather than one candidate:

- Two notes are truncated. They sit at **10,001 and 10,002 characters** — but at 13,989 and
  14,166 URL-encoded bytes. A byte cap would have cut them at the same *byte* count, not the
  same *character* count.
- Two notes **exceed 8,500 bytes intact**: 11,531 bytes (8,245 chars) and 14,013 bytes (9,849
  chars), both written successfully after the byte rule was adopted. A 14,013-byte note
  landing whole is not compatible with a ~10,000-byte ceiling.

**So measure characters, and keep notes well under 10,000.** The practical budget stays
~6,000 characters, because the real hazard is not the ceiling itself but a read-modify-write
that quietly crosses it — the cap truncates and still reports success.
