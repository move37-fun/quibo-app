# The web consent wording — decision record

**Decided 2026-09-10. This closes the `TODO(consent-copy)` that had sat in
[config/consent-statements.ts](../config/consent-statements.ts) since June 2026.**

> ⛔ **This is OUR OWN reasoned decision, not external legal advice.** No solicitor has
> reviewed this wording, and neither has Aaron — consent is not his lane (he is the tax
> sign-off; see below). Anyone quoting this document must say "reviewed and decided
> in-house", never "legally signed off". Upgrading that claim is the one way this record
> can do harm: an attestation resting on a lawyer's opinion that does not exist is worse
> than an open gap, because nobody goes looking for it again.

## What was decided

The wording shown on the calculator's capture step is **sound as it stands**, subject to
the two changes made in the same commit as this document:

1. The **Privacy Policy is now linked at the point of collection**, on the capture step
   itself rather than only in the footer.
2. The **withdrawal route is now named** rather than merely promised.

The statement is now version `web-2026-09-reviewed`:

> I agree that Quibo can use the details I've provided (name, email and mobile number) to
> calculate and confirm my CIS tax refund, and to contact me about it by phone, text,
> WhatsApp or email. I can withdraw consent at any time — reply STOP to any WhatsApp
> message from us, or email hello@quibo.co.uk.

## Why this did not need a solicitor

The task that tracked this treated one question as load-bearing for the whole design:
*is naming WhatsApp inside a consent that gates capture sound under UK GDPR Art. 7(4)?*

That framing assumes **consent is the lawful basis we rely on to contact a subbie about
their own refund**. On our reading it is not, and once that is unpicked the question stops
being finely balanced.

### The lawful basis for service contact is Art. 6(1)(b), not this tick

A subbie enters their details and asks us to calculate and confirm their CIS refund.
Messaging them about that refund — "here is your figure", "we need your CIS statements",
"your return is ready" — is **performance of the thing they asked for**, which is
Art. 6(1)(b) territory. It is not a separate purpose that needs its own permission.

So the checkbox is doing **transparency** work (Art. 13: telling people what we will do
with their details, on which channels) rather than supplying the basis for the processing.
That matters for the bundling objection, because Art. 7(4) bites where consent *is* the
basis being relied on and the service is withheld unless it is given. Where the processing
rests on contract, a tick that describes it is mislabelled at worst, not unlawful.

We have deliberately **not** rewritten the sentence to stop looking like consent. Two
reasons: the record `leads.consent_statement_version` exists precisely to evidence what
someone was shown, and a clear affirmative act is a stronger position than a notice, not a
weaker one. Belt and braces is fine. Relying on the braces alone was the error.

### PECR is the regime that actually bites, and it bites on *marketing*

The rules on unsolicited direct marketing by electronic mail (PECR reg. 22 — which covers
SMS and, on the ordinary reading, WhatsApp) are what genuinely require consent here.
Service messages about a transaction the person initiated are not direct marketing, so
reg. 22 does not reach them.

**What keeps us on the right side of that line is not this sentence — it is a filter in
the code.** [lib/whatsapp/templates.ts](../lib/whatsapp/templates.ts) `sendableTemplates`
admits only `category === "UTILITY"` templates and drops the two MARKETING
`first20_refund_followup` ones. That is a structural gate with a test on it, not a
convention. It is the real control, and it was already closed before this review.

⚠️ **Therefore: widening that filter re-opens this decision.** Do not read
"the consent wording has been reviewed" as clearance to start sending MARKETING templates.
The comment in `templates.ts` already sets out what widening would additionally require
(its own sign-off on marketing wording, **and** swapping the send guard's `!== false` for a
strict `=== true`, which is the only check that excludes the ~28 `NULL` legacy rows).

### Art. 7(4) in the round

Even taking the consent framing at face value, listing WhatsApp *beside* phone, text and
email is a choice of **channel for a service already requested**, not a bundled second
purpose. The subbie hands us a mobile number in order to be contacted about their refund.
Recital 43's concern is consent being extracted for processing that is not necessary for
the service — which is not what naming a messaging channel does.

The design that was rejected in August is the one that would have had the problem: a
separate, forced WhatsApp checkbox. That was correctly abandoned on 26 Aug 2026 and
nothing here revisits it.

## WhatsApp Business Policy — a separate test, and it is met

Meta's rules are not UK law and had to be checked on their own terms. They require an
opt-in that makes clear the person will receive messages **from this business** on
WhatsApp. Our statement names Quibo, names WhatsApp, and states the purpose.

Two supporting facts, both already true:

- **Meta has already approved the templates we send.** Utility templates on this account
  passed their review, which is where that policy is actually enforced.
- **STOP is honoured and is a policy expectation** — built 1 Sep 2026
  (`POST /api/twilio/incoming`), with `whatsapp_consent_events` as the append-only history
  and suppression record.

## Why it was not escalated

Our standing rule is to take something to Rich or Aaron only when it changes what we build,
or when it means charging on a promise we are not keeping — **and** when they have a real
choice to make. This had one defensible answer, so it was ours to decide and report.

- **Not Aaron.** He is the tax sign-off (figures, rules, tax copy) and has been clear about
  staying inside tax. Sending him a UK GDPR Art. 7 question would have produced a polite
  non-answer and burned a slot in his queue.
- **Rich gets told, not asked.** He should know we proceeded on our own reading rather than
  a solicitor's, because it is his company's risk, and he can commission external advice if
  he wants it. That is a notification, not a blocker.

## Residual risk we are accepting

Stated plainly, so that a future reader can weigh it rather than rediscover it:

- The analysis above is **ours**. A solicitor might want the sentence restructured to
  separate the Art. 6(1)(b) processing notice from the PECR consent.
- If the reasoning is wrong, the exposure is **utility messages about a person's own
  in-flight tax refund, sent to a number they typed in themselves, with STOP honoured**.
  That is a low-harm, low-complaint surface, and it is recoverable going forward even
  though individual sent messages are not.
- **This is materially less dangerous than the rest of the product's regulated surface.** A
  wrong figure on an SA100 produces a wrong tax return that looks perfectly filled in. A
  debatable consent sentence produces, at worst, a message someone did not want and can
  stop.

## What would reopen this

Any one of these means the decision no longer covers what we are doing:

- **Widening `sendableTemplates` beyond `UTILITY`** — the single most likely one. See above.
- **Contacting people about anything other than the refund they asked us to calculate** —
  cross-sell, newsletters, the wider self-assessment product. That is marketing and needs
  its own basis and its own wording.
- **Honouring a STOP over SMS** — currently a known, deliberate gap. When it closes, the
  statement can widen from "any WhatsApp message" to "any message", with a **new version
  id**. Until then the narrower wording is load-bearing: the wider one would promise a
  withdrawal route we do not have.
- **Any reword at all** — never edit a version's text in place. Mint a new id, so
  `leads.consent_statement_version` keeps meaning what each lead actually saw.

## Related

- [config/consent-statements.ts](../config/consent-statements.ts) — the wording and its version history.
- [lib/whatsapp/templates.ts](../lib/whatsapp/templates.ts) — the UTILITY-only filter this decision leans on.
- [docs/consent-withdrawal.md](consent-withdrawal.md) — the separate, still-open gap: the privacy page promises erasure and nothing deletes anything.
- [.claude/rules/lead-capture.md](../.claude/rules/lead-capture.md) — consent provenance, the three-state `whatsapp_opt_in`, and the STOP mechanism.
- [docs/n8n-lead-form-runbook.md](n8n-lead-form-runbook.md) — the `--whatsapp-named-in-consent` declaration this unblocks for campaign 3. ⚠️ That flag is about the **Facebook form's** wording, which is a different text: this decision does not answer it for you.

## Punctuation update, 12 October 2026

The app-wide removal of em dashes replaces the withdrawal sentence's dash with a colon. The wording, named channels and withdrawal mechanisms are unchanged. New captures record `web-2026-10-no-em-dash`; existing lead rows retain `web-2026-09-reviewed` and its historical wording. The source-copy guard no longer exempts the consent statement.
