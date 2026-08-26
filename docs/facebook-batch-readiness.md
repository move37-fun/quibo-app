# Facebook batch — readiness record

The go/no-go record for restarting the Facebook campaign in controlled batches of ten,
plus how the batch is measured.

## Why this file exists

This narrative lived in the note of the Things task "Restart the Facebook campaign in
controlled batches of ten signups" (`UnqvrYCqjHQAJsSjacxXQD`). That note **exceeded the
Things write cap and was silently truncated**: it ended mid-word, at `IF THE FIXES S`, in
the middle of the 17 Aug deliverability entry. Writes are cut at roughly 10,000 **characters**
and still report success, so nothing warned anyone and the task looked complete in the app.
(This line used to say "10,000 URL-encoded bytes"; the 24 Aug 2026 sweep measured every note
in the database and falsified that — see
[magic-link-signup-probe.md](magic-link-signup-probe.md#the-measurement-rule-corrected).)

**Some content is unrecoverable.** The tail past `IF THE FIXES S` is gone — there is no
version history to recover it from, and it is not reconstructed here, because inventing a
plausible ending to a launch checklist is worse than a visible gap. What follows is
everything that survived, reorganised. The task now carries a short brief and a pointer
here, which is the sanctioned remedy for a note that outgrows the cap.

## How the batch is measured — SETTLED 19 Aug 2026

**Rich's decision, verbatim** (19 Aug 2026, 14:06, thread "How I'm judging the Facebook
batch"): *"I think £100 then stop and look at result, we really count sign up as paid (but
we know they will pay £100 evenually)"*.

That resolves two things and overrides the reading put to him:

- **The £100 rule is unconditional.** Spend £100, then stop and look. It is not "£100 with
  no accounts created" — no qualifying condition.
- **A signup counts as a PAID customer.** Not details given in the calculator, and not an
  account created. A `payments` row.

His parenthetical is the published price, not the batch price: `QUIBO_FEE_AMOUNT` is £99
(£49 under a £999 claim), while the launch cohort pays `INTRODUCTORY_FEE_AMOUNT`, £10. So
the unit economics are to be judged against the eventual ~£100, even though this batch
collects £10.

**This became measurable only on 19 Aug 2026.** Before #336 the launch cohort was free and
`isBillingEligible` refused it, so "count signups as paid" would have counted zero by
construction. #336 wired the £10 to `first-20` and made it chargeable, and CLAUDE.md now
records £10 as the only price currently reachable. `payments` is still 0 rows on quibo-live,
so the first paid customer is genuinely ahead of us.

### The measurement basis, decided in-house

Not escalated, because there is no alternative worth Rich's attention: the Meta Pixel is
gated on the opt-in `analytics_ads` consent category, which defaults to off, so Meta's
conversion reporting sees only consenting visitors and cannot judge the batch. Judge it on
our own records instead — cost per signup and cost per authorised return against Meta
spend — and use Meta only for what it counts regardless of consent: spend, impressions,
clicks.

Three limits on that, all verified in code on 19 Aug 2026. **Two of the three have since
been fixed in code** — struck through below, with what replaces them:

- ~~**The Pixel's undercount cannot be quantified.**~~ **FIXED in code on 24 Aug 2026.**
  `quibo_consent` is still a client-only cookie that never reaches us, but two events now
  record what it holds: `consent_choice` (the banner answer, including the **rejection** —
  only visible because `/api/events` is not itself consent-gated) and, the one to actually
  quote, **`lead_captured.consentAnalytics`**. Coverage per signup is the share of real
  captures carrying `true`; the banner-answer counts are a different population and cannot
  see the visitor who never answers. Either way, "the Pixel sees 20-40%" was unfounded and
  is now simply measurable — **do not restate the 20-40% from this doc's history.**
- ~~**We hold no first-party landing-page-visit count.**~~ **FIXED in code on 24 Aug 2026.**
  `page_view` now has a call site — [components/analytics/PageView.tsx](../components/analytics/PageView.tsx),
  mounted in `TradeCalculatorPage` and **nowhere else**, so it counts arrivals on exactly the
  trade and town pages the ads point at. Cost per visit is computable against Meta spend
  without depending on Meta's click number.
  - ⚠️ **Count these rows; join them only where `sessionKnown` is true.** Without analytics
    consent `track()` mints an id for that single row and stores it nowhere, so on a cold
    landing page most rows are unjoinable by design and "distinct visitors" read off these
    ids would over-count badly.
- ⚠️ **Both fixes are on `develop` only and neither has produced a production row yet.**
  Checked on quibo-live 25 Aug 2026: `events` holds `calc_done`, `lead_captured`,
  `file_help_opened`, `prepared_return_opened` and `hmrc_box_guide_opened` — **zero**
  `page_view` and **zero** `consent_choice`. Neither event is backfillable, so the batch can
  only be judged on these numbers from the release forward. **If the campaign is switched on
  before `develop` is promoted to `main`, the arrivals it buys are uncounted** — that is the
  one readiness item on this page with a deadline attached to someone else's action.
- **Attribution needs the ad URLs tagged.** `/api/leads` deliberately refuses a `campaign`
  from the request body (it would let a caller fabricate attribution), so `?ref=`, read off
  `window.location` on Calculator mount, is the only on-site tie back to the ad. The 28 live
  Meta leads carry a `campaign` only because they arrived by CSV import.

### Known timing trap in the £100 rule

**At £100 of spend, "paid" will be too small a number to judge a campaign by** — most likely
zero or one — and that is a property of the pipeline rather than of the ads. At the last
campaign's ~£10 per lead, £100 buys about ten leads. For any one of them to be *paid* they
must click, work the calculator, capture, create an account, upload statements, wait for an
**admin-triggered** parse and categorise pass, answer the live questions, authorise, and be
charged.

On the last campaign's own pace — 30 leads in under two weeks — £100 of spend is reached in
roughly four to five days, so this is not a claim that completion is impossible in the
window. It is that the chain contains a once-daily human step *and* depends on the customer
uploading their statements, which is historically the step that stalls: 29 of the 30 leaked
after the click.

### How long to wait — settled 19 Aug 2026

**Rich, 19 Aug, and this bounds the whole question:** *"In all honesty I think most people
dont come back, I would be surprised if people come back to do, if we remind them a couple
times, its 2-3 days or they will never come back??"* Gabriel agreed.

So "wait until the batch has had time to finish" is **two to three days per lead, with a
couple of reminders** — not an open-ended wait. After that window a lead is lost, and counting
it as still-pending only flatters the numbers.

**That makes the £100 stop more informative than the paragraph above implies, and the earlier
framing here was too pessimistic.** Leads arrive spread across the four to five days of spend,
and each one's window is two to three days, so at the moment spend crosses £100 the leads from
the first day or two have already run their full course while the last arrivals have not.
Roughly the earlier half of the batch has resolved. That is a real read — enough to see
whether *anyone* converts — provided it is reported as "n of the ten have had their full
window" rather than as a flat conversion rate over all ten.

**One consequence worth being explicit about.** The reminders are part of the batch design
rather than a nicety: Rich's two-to-three-day window assumes them, so if nobody sends them the
window closes without the test having actually been run. That made go/no-go item 1
load-bearing for *measurement* and not only for conversion — **and item 1 is now answered:
Gabriel sends the first reply and both reminders** (19 Aug). So the risk here is no longer
"nobody owns it" but the ordinary one of a manual step needing to happen on time, for ten
leads, across a five-hour time difference for the first three days.

Read the intermediate steps throughout — details given, account created, statements uploaded,
figure approved — since those are what distinguish a bad ad from a stalled hand-off.

## Go / no-go before any spend — all of these, not most

1. **Who answers? — ANSWERED 19 Aug 2026: Gabriel does.** The twenty-four-hour WhatsApp
   window is the binding constraint and it was always a staffing question, not a build one.
   Gabriel is the named person, for both the first reply and the two reminders. **This was
   the item most likely to sink the batch** — last time 29 of 30 leads leaked after the click,
   and this is the leak — so naming an owner closes the largest single risk on this list.
   ManyChat's instant holding reply is therefore a *nice-to-have* for this batch rather than
   the alternative it was framed as.

   **The one practical constraint, with the arithmetic done.** For 24–26 Aug Gabriel is in
   Martinique, which is **UTC−4 and does not observe DST**, against UK **BST at UTC+1** — so
   **five hours behind, not the four every earlier note in this record said**. In local terms
   UK 09:00–17:00 is **04:00–12:00 in Martinique**. So covering the UK working day from there
   means starting before dawn; covering a normal Martinique morning means answering UK
   afternoon and evening, roughly 14:00–22:00 UK. Either is workable for ten leads — it just
   has to be chosen rather than discovered on the Monday. From 27 Aug the question disappears.
2. **The front door actually delivers.** Signup is magic-link first until the Google consoles
   are enabled, so a rate-limited or junked email kills the batch at step one and looks like
   an ad problem. **Measured 17 Aug — volume passes, Outlook junking does not.** See the log.
3. **Someone runs parse and categorise. — ANSWERED 20 Aug 2026: Gabriel does, from
   Martinique, with Aaron on the judgement calls.** Both are admin-only routes behind
   `requireAdminApi`, and nothing in the customer upload path triggers them, so every signup
   needs an operator pass before that customer is asked anything or shown any figure. The
   17 Aug answer named Gabriel too, but rested on a 31 Aug start that no longer exists; this
   one is taken **with** the five-hour offset rather than around it. Gabriel, 20 Aug 2026:
   *"It will still be me, with the help of Aaron. It doesn't matter that I'm in Martinique."*
   **How Aaron helps changed on 21 Aug — he reviews cases in the admin dashboard, and ABLM
   is now a published recipient on /privacy.** See the log.
4. **The £10 is wired to the right cohort.** **Now done (#336, 19 Aug 2026)**: the launch
   cohort pays £10 and is chargeable, and `PAID_COHORT_ASSIGNMENT_ENABLED` (#335) makes
   crossing twenty a deliberate flip rather than a row count. Cohort assignment is
   write-once and `return_authorisations` is append-only, so a lead assigned free stays free.
5. **The surface the ads point at is clean** — the raw `rest_of_uk` in the region select and
   the `plumberexpense` run-together both sit on the live trade pages, which is exactly where
   the traffic lands.
6. **The figures a lead is shown are right** — the apportioned group subtotal that disagrees
   with its own lines, and the categoriser offering plainly personal merchants as allowable.
   A subbie approving a tax figure is the moment we least want either.
7. **Copy approved by Rich.** He asked for the rewrite; a launch on the old copy tests
   nothing he asked for.
8. **Measurement agreed, not assumed.** **Settled 19 Aug 2026 — see above.**
9. **The £100 rule is live**: Rich, 12 Aug 2026 — "if after £100 spend we dont have sign ups
   we need stop and speak". A hard stop set before switching on, not a thing to remember.
   Read with the timing trap above.

**Not go/no-go, but name them to Rich rather than let him discover them.** The automatic
second check that flags an over-claim is switched **off**: Aaron approved the approach on
13 Aug but never gave the thresholds, so real traffic runs without that safety net. And
production had never produced a statement batch or a categorise proposal, so the first real
customer through is genuinely the first and the production path cannot be rehearsed without
consuming a real slot. Rehearse on staging; treat customer one as supervised.

## Date — **DECIDED: Monday 2026-08-24**

Gabriel, 19 Aug 2026: *"I will start running the campaign on Monday, so August 24"*. That
settles a date that had moved twice — 24 Aug → **31 Aug** on 17 Aug, then back to **24 Aug** on
18 Aug — and which the note truncation had left reading 31 Aug, because the write recording the
second move was one of the log entries the cap ate.

**One consequence, recorded because two go/no-go items were settled on the assumption it
removes.**
The 17 Aug move to 31 Aug existed so the batch would not run while Gabriel was in Martinique
(15–26 Aug, **five hours behind** UK — see item 1; earlier notes in this record said four, and
that was wrong — on reduced hours), and two items were settled *on that basis*:

- **Item 3** — "keep the parse pass manual, a fixed daily pass run by Gabriel, with the batch
  moved to 31 Aug so it never runs from Martinique".
- **Item 1** — "a 31 Aug start puts Gabriel back in UK hours, so 'it cannot be him by default'
  no longer follows from the dates".

24 Aug is inside the Martinique window, so both lost the assumption they were resting on.
**Both have since been answered directly rather than by the calendar** — item 1 on 19 Aug
(Gabriel answers WhatsApp) and item 3 on 20 Aug (Gabriel runs the parse pass from
Martinique, with Aaron on the judgement calls). So neither now depends on where Gabriel is,
and the arrangement rejected on 17 Aug is the one deliberately adopted on 20 Aug — the
difference being that a later start is no longer on the table to be preferred to it. The
decision to run on 24 Aug is taken and is not re-litigated here; this section stays because
the *stated justification* under both items' 17 Aug wording is dead, and a reader who finds
that wording elsewhere should know the calendar is no longer what carries them.

**Operating window** — this is what dates the task, not engineering readiness. Run on
business days and pause Friday through the weekend: WhatsApp only permits a free-form reply
within twenty-four hours of a user's message, so a lead arriving on a Saturday goes cold
before anyone is at a desk.

**Baseline to beat**: the first campaign produced 30 leads in under two weeks at under £10
per lead (David's figures). The failure was downstream — only one of those 30 was followed
through to completion, partly because the PDF generator and the admin dashboard were not
live and tracking meant reading logs by hand. Both now exist.

**What is being tested this time**: the new journey where the subbie works through the
calculator unaided and receives a generated PDF instantly, instead of waiting on manual
follow-up. Release #305 is on main, `CUSTOMER_DASHBOARD_ENABLED` is live, `/signup` serves a
real form, and the trade pages carry the account hand-off — verified on production.

## Log

- **2026-08-17 — item 3 answered**: keep it manual, a fixed daily pass run by Gabriel, with
  the batch moved to 31 Aug so it never runs from Martinique. Automating the trigger was
  rejected for this batch because the categoriser still offers plainly personal merchants as
  allowable, and giving a second person admin on quibo-live was rejected too — it grants
  access to 31 real leads' PII and asks a non-expert to judge that categoriser.
- **2026-08-17 — item 3 understated the work.** It is not "an operator click".
  `StatementParseRunner` parses one file per request, sequentially and client-side, so the
  operator keeps a browser tab open through up to twelve model calls per customer; and
  `CategoriseButton` is disabled unless the batch reconciles, which makes a partial batch a
  judgement call rather than a retry. That is why it stays with someone who can read a parse
  report.
- **2026-08-17 — new pre-batch check.** `ANTHROPIC_API_KEY` now lists on the production
  Worker, so the `wrangler.jsonc` comment calling it unset is stale — but a listed *name* is
  not a non-empty *value*, and the symptom of an empty one is a 503 `not_configured` on the
  first real parse. (Since proven non-empty in both environments on 18 Aug; what is proven is
  length, not validity, so the first real parse is still the first proof it works.)
- **2026-08-17 — item 1's constraint moved.** A 31 Aug start puts Gabriel back in UK hours,
  so "it cannot be him by default" no longer follows from the dates. Naming who answers the
  WhatsApp window remains a decision.
- **2026-08-17 — item 2 is measured and is a partial fail.** On the real send path against
  real inboxes:
  - **Volume passes comfortably**, and the fear in the item was wrong. Production accepted
    and delivered 12 of 12 magic links in 12 seconds. **Production's ceiling is 100 auth
    emails/hour**, read off Auth → Rate Limits on quibo-live. It is project-wide, shared with
    staff `/admin` logins and existing-customer sign-ins, but at a batch of ten the pool is
    roomy.
  - **A correction worth keeping**, because it is the kind of mistake that repeats: this
    entry first said 30/hour for production. That figure was quibo-test's, and production was
    inferred to match on "same GoTrue version, same settings shape". **That inference was
    wrong** — `rate_limit_email_sent` is per-project config and the two genuinely differ
    (test 30, live 100). Read it per project; never carry it across.
  - **Deliverability half fails.** Gmail inboxed it; **Outlook junked it**. So the item's
    premise ("already lands in junk on Gmail and Hotmail") is half wrong in each direction.
  - **It is not an authentication problem**, so nobody should go hunting DNS: both copies got
    `spf=pass`, `dkim=pass`, `dmarc=pass`, and Outlook added `compauth=pass reason=100` with
    `BCL:0` — its strongest verdicts — then junked on **content** (SCL 5). The email was
    HTML-only with no `text/plain` part, 1368 bytes carrying 123 characters of visible text,
    and exactly one link pointing at a shared `sendgrid.net` redirector. That is a phishing
    shape, and it is the only email a new subbie ever gets.
  - **The fixes**, filed to land before a 31 Aug start: SendGrid link branding so clicks come
    from a Quibo domain, and a branded signup-confirmation template — it turned out to be the
    one auth template never written, which is why the generic one was in use. Visibility work
    alongside: Microsoft SNDS/JMRP, and a DMARC `rua`, because we only learned about this
    junking because a human checked a junk folder by hand.

  *(The remainder of this entry was lost to the Things note cap — see "Why this file
  exists". Per commit 3e60ef0, turning off SendGrid click tracking resolved the junking, so
  the branded-link fix is no longer the load-bearing one. The DMARC `rua` named here as
  pending was added on 18 Aug 2026 and reports are arriving; what is still missing is
  anything that reads them — see `docs/magic-link-signup-probe.md` §3 item 4.)*

- **2026-08-19 — item 1 is ANSWERED: Gabriel answers WhatsApp.** The largest single risk on
  this list, and it closes as a naming decision rather than a build. He covers the first reply
  and both of Rich's reminders. ManyChat's holding reply drops to a nice-to-have for this
  batch.

  **A figure this record had wrong, corrected here because it bears on a reply window.** Every
  earlier note said Martinique was "four hours behind" the UK. It is **five** in August:
  Martinique is UTC−4 and observes no DST, the UK is on BST at UTC+1. UK 09:00–17:00 is
  04:00–12:00 local, so the choice for 24–26 Aug is an early start to cover the UK working day,
  or a normal local morning covering roughly 14:00–22:00 UK. From 27 Aug it is moot.

  **Item 3 did not close with it.** It still rests on the assumption the date change removed —
  the once-daily parse pass running from five hours behind on reduced hours for the batch's
  first three days, which is precisely the arrangement rejected on 17 Aug when a later start
  was still on the table. *(Closed the next day — see the 20 Aug entry.)*

- **2026-08-20 — item 3 is ANSWERED: Gabriel runs the pass from Martinique, with Aaron on the
  judgement calls.** Gabriel, 20 Aug 2026: *"It will still be me, with the help of Aaron. It
  doesn't matter that I'm in Martinique."* This is the last go/no-go item that was open on a
  staffing question rather than on a build.

  **What it accepts, said plainly rather than left implicit.** The once-daily pass runs on
  Martinique hours for 24–26 Aug, so a customer who uploads late in the UK day can wait up to
  roughly a day longer than a UK-hours pass would make them — inside Rich's two-to-three-day
  window, but eating into it. No local hour is committed to: the constraint is one pass per
  business day, not a clock time, and pinning an hour we would then miss is worse than
  naming the window. From 27 Aug the offset is moot.

  **What it does NOT authorise, because this is where the decision could quietly drift.**
  ⚠️ **SUPERSEDED THE NEXT DAY — see the 21 Aug entry: Aaron DOES get admin, and the
  disclosure was published before the invite.** The paragraph is kept because its reasoning
  is what forced the disclosure, but do not read it as the current arrangement.
  Aaron helping is not Aaron getting admin on quibo-live. The 17 Aug rejection of a second
  admin gave two reasons and only one of them is answered here: Aaron plainly *can* judge a
  categoriser — that is his trade, and it is why his help is worth having — but admin still
  grants access to every live lead's PII, which his advising does not require. He also is not
  on the sub-processor list, and `/privacy` §5 tells a data subject we share their data
  "only with the service providers who help us run Quibo" and then prints that list. So
  advice on **rules and patterns** ("is this category allowable?", "how do I read a partial
  reconcile?") needs no customer data to leave and is what this decision covers; putting a
  **named customer's** statements or proposals in front of him is a disclosure the privacy
  page currently rules out by its own wording. That is filed as its own task rather than
  settled here, and it is not hypothetical — Andrew Bain's prepared return was already sent
  to Aaron on 14 Aug.

- **2026-08-21 — Aaron reviews cases through the ADMIN DASHBOARD, and ABLM Associates Ltd is
  published as a recipient on /privacy.** Gabriel, 21 Aug 2026: *"Aaron will have access to
  the admin dashboard! Aaron will take a look at everything via the admin dashboard too."*
  This settles the task that the 20 Aug entry filed separately, and it settles it the larger
  way round: not "advice on rules and patterns", but a named recipient with a disclosure.

  **It is a deliberate reversal of the 17 Aug rejection, recorded as one.** That rejection
  gave two reasons. Aaron being the expert answers the second ("asks a non-expert to judge
  that categoriser") completely. It does **not** answer the first: admin reaches every live
  lead's PII through `requireAdminApi`, not only the cases he is asked about, so the scope is
  the whole database rather than one customer's proposals. That cost is accepted, not
  dissolved.

  **The disclosure ships BEFORE the invite, not before the batch.** `/privacy` §5 says "these
  are the ones handling your data today" and prints the active list; the moment Aaron holds
  the credential that sentence is false. `config/subprocessors.ts` already set this precedent
  with Stripe — flip to `active` when the path opens, because once the credential exists
  there is no later deploy to hang the disclosure on. So the ordering is: this PR merges and
  deploys, **then** `inviteAdmin` runs. Not the other way round.

  **The recipient is the FIRM.** ABLM Associates Ltd, Companies House 15126877 — verified by
  two converging facts, because a name-only match would have named the wrong company: the
  registered office matches the ablm.co.uk footer, and Aaron Burton is a serving director.
  The near-identical ABLM ASSOCIATES UK LTD (08210463) shares a director but has neither the
  address nor an Aaron.

  **"Dashboard-only, no downloads" is a POLICY, not a mechanism — and this is the soft spot.**
  Gabriel, 21 Aug 2026, confirmed the arrangement is dashboard-only. It is what makes the
  erasure story hold: data reviewed in place never leaves the system boundary, so it stays
  inside whatever deletion mechanism eventually lands (still unbuilt). But `file-url` mints a
  download credential for any admin, so nothing enforces it. The /privacy copy therefore
  describes the arrangement ("they review your case inside our own system") and stops short
  of promising we keep no copies — a reassuring-direction claim we could not stand behind.

  **Follow-up, named and deliberately NOT built today.** `AppRole` is `admin | user`, and its
  own comment invites richer roles on the `app_role` enum. A read-only reviewer role is the
  fix-at-cause answer to "he does not need every lead's PII" — a new role, new middleware
  paths and new tests, which is not a Friday-before-a-Monday-batch change.

  **One past disclosure predates all of this and is not retrospectively covered.** Andrew
  Bain's prepared return was emailed to Aaron on 14 Aug 2026, when ABLM was on no list and
  the arrangement was neither dashboard-only nor published. Recording it rather than letting
  the new entry imply it was always fine; whether Andrew is told is a decision, still open.
