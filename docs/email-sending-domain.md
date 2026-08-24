# Separate sending domain for outbound email

The manual, non-code steps that give Quibo a place to send **outreach** email from without
putting **auth** email at risk. Nothing in this document changes application code — it is DNS,
a mailbox, and third-party console configuration. Owners are named per step.

Written 24 Aug 2026, after the question "Instantly wants a first and last name for
`hello@quibo.co.uk` — what should I put?" turned out to have a wrong premise: `hello@` is not a
spare mailbox to warm.

---

## 1. Why this exists

`hello@quibo.co.uk` is the **transactional auth sender**. Every magic link — including the
admin dashboard's only route in — is sent as `hello@quibo.co.uk` through the SendGrid subuser
`u111324503`, DKIM-signed `d=quibo.co.uk`. That deliverability was **fixed on 18 Aug 2026**,
six days before this document, by disabling SendGrid click and open tracking: Outlook went from
`SCL 5` (Junk) to `SCL 1` (Inbox).

Pointing a cold-outreach tool at that same address risks giving that back:

- **Sending IPs are separate, domain reputation is not.** Instantly would send through Google
  Workspace IPs, not SendGrid's, so IP reputation is genuinely independent. But spam complaints
  against `hello@quibo.co.uk` degrade the reputation of **`quibo.co.uk`**, which is the aligned
  DKIM domain (`d=`) on every auth message. Gmail and Microsoft both score the domain, not only
  the IP.
- **The blast radius is sign-in.** A magic link that lands in Junk is not a marketing
  inconvenience; it is a customer who cannot reach `/dashboard` and a staff member who cannot
  reach `/admin`.
- **Instantly would hold the mailbox.** Warmup needs read *and* send access (Google OAuth, or
  SMTP + IMAP) so it can retrieve warmup mail from spam and reply to it. `hello@` receives
  subbie correspondence, so that is a third party with standing access to personal data — see
  [§7](#7-compliance).

⚠️ **Scope note, stated once and then set aside.** The standard Instantly playbook — several
domains, several mailboxes each, weeks of warmup — is built for agencies sending thousands of
cold emails a month. Quibo's outbound population today is **28 stale July leads plus a trickle
of new Meta leads**. That is lifecycle email, not a cold-outreach programme, and it does not
need an outreach farm. This spec is therefore deliberately **one domain, one mailbox**. If the
plan is actually cold prospecting into a bought list, the compliance section below is the part
to read first, not the DNS section.

---

## 2. Decision: a separate registered domain, not a subdomain

**Chosen: a separate registered domain.** `mail.quibo.co.uk` was considered and rejected.

Both were on the table in the original recommendation and they are not equivalent:

| | Subdomain (`mail.quibo.co.uk`) | Separate domain (e.g. `getquibo.co.uk`) |
| --- | --- | --- |
| SPF / DKIM scoping | Independent | Independent |
| DMARC policy scoping | Independent (needs `sp=` on the apex to be explicit) | Independent |
| **Reputation isolation** | **Partial** — Gmail and Microsoft roll signals up to the organisational domain | **Full** — no shared organisational domain |
| Brand recognition | Higher (recipient sees `quibo.co.uk`) | Lower — must be mitigated in copy |
| Cost | £0 | ~£8–12/year |
| Disposable if burned | No — burning it damages `quibo.co.uk` | Yes |

The deciding factor is the last row. The entire point of this exercise is that if outreach
reputation goes bad, **auth email must be untouched**. A subdomain does not deliver that; it
only reduces the coupling. For ~£10 a year, the separate domain removes the risk instead of
shrinking it.

The real cost of the separate domain is **recognition**: a subbie who filled in a Meta lead
form for "Quibo" may not recognise `getquibo.co.uk` and may mark it as spam — which is exactly
the outcome being designed against. Mitigation is in [§6](#6-instantly-configuration--owner-gabriel):
a real human name in the `From:`, and the word Quibo plus the reason for writing in the first
line of the body.

**Current DNS state, for the record** (measured 24 Aug 2026):

- `mail.quibo.co.uk` is **unused** — no MX, no TXT. Nothing is being displaced either way.
- Apex DMARC is `v=DMARC1; p=none; rua=mailto:hello@quibo.co.uk;` — **no `sp=`**, so subdomains
  inherit `p=none` today. (Note this record now carries a `rua`; older notes saying Quibo has no
  DMARC reporting at all are stale. The reports land in the human `hello@` inbox, where nobody
  reads them — worth redirecting, but out of scope here.)

---

## 3. Pick and register the domain — owner: Gabriel

Criteria, in priority order:

1. **Obviously Quibo** to someone who has heard of Quibo once. This is the mitigation for the
   recognition cost above, so it outranks brevity.
2. **`.co.uk` or `.uk`** — the audience is UK construction subcontractors, and a `.com` or a
   novelty TLD reads as less legitimate to them.
3. Short enough to fit a signature without wrapping.
4. **Not** a typo-variant or a lookalike of `quibo.co.uk` (e.g. `qulbo.co.uk`). Those are what
   phishing looks like, and filters treat them accordingly.

Candidates, all of which returned **no NS records** on 24 Aug 2026:

| Candidate | Note |
| --- | --- |
| `quibo.uk` | Shortest, clearest match to the brand. **First choice.** |
| `getquibo.co.uk` | Conventional, unambiguous |
| `tryquibo.co.uk` | Same shape, slightly softer |
| `quibotax.co.uk` | Says what it is; slightly narrower if the product broadens |
| `joinquibo.co.uk` | Weakest — "join" implies a membership that does not exist |

⚠️ **"No NS" is a weak availability signal, not proof.** A registered-but-unconfigured domain
also returns no NS. **Confirm at the registrar before assuming any of these are free.**

Register at the same registrar as `quibo.co.uk` if convenient, then **move DNS to Cloudflare**
so both domains are administered in one place. `quibo.co.uk` already uses Cloudflare
(`joaquin.ns.cloudflare.com`, `maya.ns.cloudflare.com`).

---

## 4. Mail hosting — owner: Gabriel

**Add the new domain to the existing Google Workspace tenant as a secondary domain**, and
create one user on it. `quibo.co.uk` is already Google Workspace (`aspmx.l.google.com`), so this
is the path of least new infrastructure.

- **Secondary domain, not a domain alias.** An alias merely mirrors existing mailboxes at the
  new address and cannot hold its own user; a secondary domain can. This distinction is easy to
  get wrong in the Admin console and produces a mailbox that will not authenticate in Instantly.
- **One mailbox.** `gabriel@<newdomain>` (or Rich's, if Rich answers replies — see
  [§6](#6-instantly-configuration--owner-gabriel)). Business Starter is ~£6/user/month.
- **A separate tenant is not needed** at this volume. It is what an agency running many client
  domains would do; it doubles the admin surface for no benefit here.

---

## 5. DNS records on the new domain — owner: Gabriel

All added in Cloudflare, on the **new** domain. MX and TXT records are never proxied, so the
orange-cloud toggle does not apply.

| Type | Name | Value | Notes |
| --- | --- | --- | --- |
| MX | `@` | `1 smtp.google.com` | Google's current single-record form. The older five-record `aspmx`/`alt1–4` set is equivalent; do not mix the two. |
| TXT | `@` | `v=spf1 include:_spf.google.com ~all` | Google only. **Do not add Instantly to SPF** — Instantly relays through the connected Google mailbox, so it never sends as its own IP. |
| TXT | `google._domainkey` | *(generated)* | Generate in Admin console → Apps → Google Workspace → Gmail → **Authenticate email**, at **2048-bit**. Selector defaults to `google`. Start authentication in the console *after* the record resolves. |
| TXT | `_dmarc` | `v=DMARC1; p=none; rua=mailto:dmarc@<newdomain>; fo=1;` | Starts permissive so nothing is silently dropped while warmup runs. |

**Then, after 2–4 weeks of clean aggregate reports**, tighten to
`v=DMARC1; p=quarantine; pct=100; rua=mailto:dmarc@<newdomain>; fo=1;`. A domain that sends
outreach under `p=none` forever looks unmaintained to the receivers who bother to check.

Verify each record resolves before moving on:

```sh
dig +short MX  <newdomain>
dig +short TXT <newdomain>
dig +short TXT google._domainkey.<newdomain>
dig +short TXT _dmarc.<newdomain>
```

### What NOT to touch on `quibo.co.uk`

This is the half that protects the thing being protected. **No record on `quibo.co.uk` changes
as part of this work.** Specifically:

- ⛔ **Do not add the new domain, Instantly, or Google to the apex SPF record.** The apex is
  `v=spf1 include:_spf.google.com ~all` and has **no SendGrid include** — which looks like a
  bug and is not one. Auth mail's envelope-from is `em1602.quibo.co.uk`, where SPF passes on its
  own; DMARC then passes by relaxed alignment plus the aligned `d=quibo.co.uk` DKIM. Editing the
  apex to "help" is how that gets broken.
- ⛔ **Do not touch the `s1`/`s2` DKIM CNAMEs.** They are SendGrid's, and auth mail's DMARC pass
  depends on them.
- ⛔ **Do not tighten the apex DMARC to `p=quarantine` in the same change.** If it is ever
  tightened, that is its own piece of work with its own verification, because the failure mode
  is silently junked magic links.

---

## 6. Instantly configuration — owner: Gabriel

### The name fields — the original question

Put a **real person's first and last name**: **Gabriel Guerin**, or Rich's full name if Rich is
the one who will actually answer replies. Instantly uses it as the `From:` display name and
exposes it as a merge tag for signatures, so it names whoever recipients will reply to.

Two things not to put:

- **An invented persona.** Quibo prepares real SA100/SA103S returns that a subbie signs and
  posts. A fabricated human name on correspondence about someone's tax return is indefensible
  the first time it is questioned, and it comes apart the moment a lead telephones or Aaron is
  copied on a thread addressed to someone who does not exist.
- **"Quibo" / "Team".** `Quibo Team <…>` is precisely the bulk-mail shape warmup is trying to
  escape, and it renders merge tags as nonsense ("Hi, Team here").

### Connection and warmup

- Connect the mailbox by **Google OAuth**, not SMTP + IMAP passwords.
- Warmup ramp: start **3–5/day**, increase **~2/day**, cap at **30–40/day**, reply rate ~30%.
- **Warm for at least 14–21 days before the first real send.** There is no way to shorten this
  that is not just sending cold mail from a cold domain.
- Real-send ceiling: **30–50/day** from the single mailbox. Google Workspace permits 2,000/day,
  which is irrelevant — the binding limit is reputation, not the quota.

### Copy, to mitigate the recognition cost

Because the domain is new and not `quibo.co.uk`, the first line of the body must do the work
the domain no longer does: say **Quibo**, and say **why we are writing to this person**
(they submitted a form, and when). Do not open with a pitch.

---

## 7. Compliance

### Instantly becomes a sub-processor

Instantly would hold read and send access to a mailbox receiving subbie correspondence. That is
a third party processing personal data on Quibo's behalf, and
[config/subprocessors.ts](../config/subprocessors.ts) is a maintained list published on
`/privacy` — currently Supabase, Cloudflare, Twilio, Anthropic, Plaid, ABLM and Stripe.

**An entry is required before the mailbox is connected**, following the `status` convention
already in that file (`planned` until data can actually reach them; `active` from the deploy
that makes them a recipient — the Stripe entry documents this reasoning at length). The entry
needs Instantly's legal entity, processing location, and the transfer mechanism relied on for
UK→US.

Worth noting while in that file: **SendGrid is not currently listed** either, and it has
processed every customer's email address since auth email went live. That is a pre-existing
gap, not one this work creates, but it is the same list and the same argument.

### ⚠️ PECR, and the 28 July leads

This is the part that decides whether the outreach can happen at all, and it is not a DNS
problem.

Under **PECR**, unsolicited marketing email to an individual needs consent or the soft opt-in.
**Sole traders and unincorporated partnerships are treated as individuals** — which is most CIS
subcontractors. So the protection applies to essentially this entire audience.

- **New Meta leads: fine.** Consent is captured at the form, and the provenance is recorded —
  `leads.consent_method` is server-determined and never read from a request body.
- **The 28 July 2026 imported leads: not established.** Their
  `lead_import_batches.consent_statement` is **NULL**, the source is `not_captured`, and the
  batch note records that the wording shown to them **is not recoverable**. That is the same
  fact that caused those rows to be split into `first-20-free` on 19 Aug 2026 rather than being
  charged — the reasoning was that charging on a promise we cannot produce is indefensible.
  **The identical reasoning applies to marketing to them.**

**Recommendation: do not sequence the 28.** They are a month old with zero authorisations, and
warming a domain for three weeks to email a population whose consent wording cannot be produced
spends the new domain's reputation on the least defensible send available. Point the warmed
mailbox at **new** leads, whose consent is documented.

If they are to be contacted anyway, that is a decision for Rich with the consent gap stated
explicitly — not one to make by default because the mailbox happens to be warm.

---

## 8. Verification — owner: Gabriel

Before the first real send, all of:

1. **`mail-tester.com`** — send from the new mailbox, require **10/10**, and read the SPF, DKIM
   and DMARC lines individually rather than trusting the score.
2. **Google Postmaster Tools** — add the new domain. Domain reputation will read "no data" until
   volume exists; the point is that it is registered before sending, not after.
3. **Read the headers on a real Outlook inbox.** This is the receiver that junked auth mail at
   `SCL 5` while every authentication check passed, so it is the one that matters. Require
   `spf=pass`, `dkim=pass`, `dmarc=pass`, and check `X-MS-Exchange-Organization-SCL` — **1 is
   the target, 5 is the known-bad value**.
4. **Re-confirm auth email is unaffected.** Send a magic link, read its headers, and confirm
   `SCL 1` on the same Outlook inbox. This is the whole point of the exercise; verify it rather
   than assuming it.

⚠️ **Do not enable click or open tracking in Instantly** without re-running step 3. A shared
tracking redirector in the link is the single variable that put auth mail in Junk at `SCL 5`,
and disabling it is what fixed it. The same mechanism applies to outreach.

---

## 9. Rollback

The design goal is that rollback is uneventful. If the new domain's reputation is damaged:

- Stop sending from it. `quibo.co.uk` is untouched by construction — no record on it changed,
  and no auth mail was ever sent from the new domain.
- The domain is disposable. Register another and repeat §3–§6; the cost is ~£10 and three weeks
  of warmup.
- Disconnect Instantly from the mailbox and update its `subprocessors.ts` entry.

There is deliberately **no rollback needed for auth email**, because nothing in this plan
modifies it.

---

## 10. Boundaries

Claude Code does **not** do any of the following, and none of it is scripted in this repo:

- Register domains or spend money.
- Create Google Workspace users or generate DKIM keys.
- Connect a mailbox to Instantly or grant OAuth access.
- Send marketing email to any lead.

The one code-side deliverable that follows from this document is the
[config/subprocessors.ts](../config/subprocessors.ts) entry in [§7](#7-compliance), which is a
normal PR.
