# Retention & GDPR recommendation — subcontractor personal data

**For:** Aaron (tax) and Rich (director) · **Prepared:** 10 August 2026 · **Status:** recommendation, awaiting sign-off

Aaron asked on 22 July whether retaining subbie details would ease repeat custom, and to check
the data rules first. This is the answer. It is a recommendation, not a decision — the numbers
in §4 need Aaron's confirmation on the tax windows and Rich's on the commercial ones before
anything is built or published.

**Nothing is at risk while production stays dark.** No real taxpayer has flowed through the
identity-capture path yet. This needs settling *before* they do, because the point-of-entry
wording (§6) has to be right the first time — you cannot retrospectively tell someone what you
were going to do with data they already gave you.

---

## 1. The short answer

**Yes, you can retain it — but not as one pile with one clock.**

Three things follow, and the middle one is the one that matters commercially:

1. **Tax-record retention is easy to justify.** Keeping the data that supports a return we
   prepared, for **six years from the end of the tax year the claim relates to**, is
   defensible on two independent grounds that happen to converge on the same number (§4).
2. **Retention "for repeat custom" is a different purpose and needs its own, shorter clock
   and its own lawful basis.** It cannot ride along on the tax clock. Holding someone's UTR
   for six years because HMRC might enquire is lawful; holding it for six years *so we can
   sell to them again* is not the same claim, and bundling the two is the single most likely
   way this goes wrong. The good news is the commercial benefit mostly needs the *cheap* data
   (name, mobile, trade, which years we filed), not the dangerous data (UTR, NI, DOB, address).
   Recommendation in §4.
3. **We currently cannot honour a deletion request.** Not "it's manual" — there is no
   mechanism at all, and worse, the obvious manual approach silently leaves data behind (§5).
   This is the item that turns a policy into a promise we can keep.

---

## 2. What we actually hold today

Read off the live schema on 10 August 2026, not from the privacy policy's description of it.

| Where | Personal data held | Sensitivity |
| --- | --- | --- |
| `leads` | name, mobile, email, self-described trade, tax year, CIS status, income band, marketing consent + provenance | Ordinary contact data |
| `cis_documents` | **UTR, NI number, full name, date of birth, address, postcode, phone, employer ref** — all encrypted at rest | **Highest.** Full identity set |
| `bank_statement_uploads` | account label, statement period, file references | Reference only |
| Private storage buckets | **the uploaded bank statement and CIS document images themselves** | **High** |
| `parsed_statements` | **the full parsed transaction set** extracted from those statements | **High** |
| `bank_feed_transactions` | transaction description, merchant, amount, date (bank feed is dark) | High |
| `whatsapp_messages` | **free-text message bodies**, from/to phone numbers | Unbounded — free text |
| `contact_enquiries` | name, email, phone, trade, free-text message | Ordinary |
| `events` | analytics payloads incl. calculator figures, session id | Pseudonymous |
| `live_question_answers` | the subbie's answers about their own expenses | Moderate |
| `return_declarations` | the four declaration confirmations, timestamped | Evidential |
| `payments` | Stripe id references only, never card data (billing is dark) | Reference only |
| `admin_audit_log` | staff actor email, action, subject, outcome | Accountability record |

**Two notes on the sensitive row.** UTR, NI, DOB and address are **not** "special category" data
under Art. 9 — no Art. 9 condition is needed, and it's worth saying so plainly because people
assume otherwise. But they are exactly the set needed to impersonate someone to HMRC, so the
encryption-at-rest and never-decrypt-in-the-staff-UI controls are the right call and should be
described as risk controls, not as a legal basis.

**The scope grew after Aaron's question.** In July this was about PII passing through the
paper-post render. It now covers a stored residential identity set (`cis_documents`), and since
6 August, statement contents transmitted to Anthropic for parsing. Any recommendation written to
the July scope would be out of date on arrival.

---

## 3. Lawful basis — per purpose, not per dataset

The basis changes with *why* we're holding it, which is why one blanket period doesn't work.

| Purpose | Lawful basis | Notes |
| --- | --- | --- |
| Preparing and delivering the claim | **Contract**, Art. 6(1)(b) | Cleanest basis; covers everything needed to produce the return |
| Keeping the records that support a filed return | **Legitimate interests**, Art. 6(1)(f) | See below — this is the one doing the real work |
| Our own statutory accounting records | **Legal obligation**, Art. 6(1)(c) | Covers *our* books, **not** the subbie's UTR |
| Marketing follow-up | **Consent**, Art. 6(1)(a) + PECR | Already the published basis; withdrawable |
| Retention for repeat custom | **Legitimate interests**, Art. 6(1)(f) | Needs its own LIA and its own shorter clock (§4) |

**The important correction for Aaron.** HMRC's five-year record-keeping rule is the
**subcontractor's** duty, not ours — we are not the taxpayer, and it is not a legal obligation
we can point at to justify holding their data. It's evidence that the data *stays relevant* for
that long, which supports a legitimate-interests case, but the basis is Art. 6(1)(f) and it
needs a written Legitimate Interests Assessment. Claiming Art. 6(1)(c) here would be the
easiest mistake to make and the hardest to defend.

---

## 4. How long — the recommended schedule

### The legal windows, sourced

| Window | Length | Runs from | Source |
| --- | --- | --- | --- |
| Subbie's own record-keeping duty | at least **5 years** | the 31 January submission deadline | gov.uk, self-employed records |
| Late-filed return (>4 yrs late) | **15 months** | when the return is sent | same |
| HMRC discovery — ordinary | **4 years** | end of the year of assessment | TMA 1970 s.34 |
| HMRC discovery — careless | **6 years** | end of the year of assessment | TMA 1970 s.36(1)/(1B) |
| HMRC discovery — deliberate | **20 years** | end of the year of assessment | TMA 1970 s.36(1A)/(1B) |
| Claiming overpaid tax (why we offer 4 years back) | **4 years** | end of the relevant tax year | Sch. 1AB para 3 TMA 1970 |
| Contract claim against us | **6 years** | the breach | Limitation Act 1980 s.5 |

### The recommendation

**Six years from the end of the tax year the claim relates to**, for return-supporting data.
Two independent reasons land on six, which is what makes it defensible under storage limitation
rather than arbitrary: HMRC's careless-behaviour discovery window, and our own exposure to a
contract claim from the subbie. For a 2025/26 claim that means deletion around **April 2032** —
which also sits just after the subbie's own duty expires (31 January 2032), so we are not the
reason they lose their records.

**Do not adopt 20 years** to cover deliberate behaviour. Storage limitation means choosing the
window for the ordinary case and handling the exception by exception — a targeted legal hold
that suspends deletion for a specific person when an enquiry or dispute is actually live.

| Data | Recommended period | Why |
| --- | --- | --- |
| `cis_documents` identity set (UTR, NI, DOB, name, address, phone) | **6 years** from end of tax year | Needed to evidence and defend the return |
| Uploaded statement/CIS images (storage buckets) | **6 years** from end of tax year | An enquiry asks for the source document; a figure without it is weak evidence. **Aaron to confirm** — if a reconciled figure suffices, these drop to 12 months post-filing and it's a large risk reduction |
| `parsed_statements`, `bank_feed_transactions` | **6 years** from end of tax year | Same evidential role as the images |
| `return_declarations` | **6 years** from end of tax year | The evidence the subbie made the declaration; must outlive challenges to it |
| `live_question_answers` | **6 years** from end of tax year | Supports how a figure was arrived at |
| `leads` — became a customer | **6 years** from end of last tax year filed | Rides the tax clock |
| `leads` — never became a customer | **24 months** from last engagement, then delete | No return to defend, so the tax clock cannot justify it |
| Marketing consent + provenance | for as long as we market, **+ 24 months** after withdrawal | Art. 7(1) demonstrability — keep the *proof*, stop the *use* |
| `whatsapp_messages` bodies | **24 months** | Free text; unbounded content, low evidential value |
| `contact_enquiries` | **24 months** | Ordinary correspondence |
| `events` analytics | **26 months**, then delete or strip identifiers | Industry-standard analytics ceiling |
| `payments` | **6 years** | Our own statutory accounting records — genuinely Art. 6(1)(c) |
| `admin_audit_log` | **6 years**, on its own clock | Must **outlive** the record it audits — see §5 |
| Repeat-custom minimal set (name, mobile, trade, years filed) | **24 months** from last contact, renewable on contact | The commercial ask, sized honestly |

### Answering the commercial question directly

Rich and Aaron want repeat custom to be easy. It can be, and it does **not** require holding the
dangerous data:

- **Keep** name, mobile, email, trade, and which tax years we've filed. That's enough to reach
  out next January and to know what we did last time.
- **Do not keep** UTR, NI, DOB or address *for that purpose*. They'll still be held for the tax
  window, but under a different basis — and once that window closes they go, even if the person
  is still a customer. Ask for them again; a returning subbie re-entering a UTR is a few seconds,
  and it's also a free accuracy check.

Third-party providers set their own clocks and we only disclose them: **Anthropic currently
retains API data for 30 days** by default. Zero Data Retention is available on request and is
worth having for bank statements — already tracked separately, and it needs no code change.

---

## 5. What has to be built before any of this is true

This is the part that turns the policy into something we can honour. Confirmed against the live
schema on 10 August 2026.

**There is no deletion mechanism at all** — no scheduled deletion, and no code anywhere that
removes a stored file or a row. The privacy page already promises deletion on request, so today
that promise rests entirely on someone doing it by hand.

**And the obvious manual approach leaves data behind.** Deleting the `leads` row cascades into
`cis_documents`, `bank_statement_uploads`, `return_declarations` and `lead_notes` — but:

| Survives a `leads` deletion | Why | Verdict |
| --- | --- | --- |
| **`parsed_statements`** — full transaction set | no foreign key on `lead_id` at all | **Gap.** The most sensitive derived data survives silently |
| **`whatsapp_messages`** — message bodies | `lead_id` set to null | **Gap.** Free-text content orphaned but intact |
| **Storage bucket objects** — the statement and document images | rows reference paths; deleting a row never deletes the object | **Gap.** The actual documents remain |
| `events` payloads | `lead_id` set to null | Acceptable if identifiers are stripped, not just unlinked |
| `payments` | `lead_id` set to null | Correct — statutory accounting records should survive |
| `admin_audit_log` | no foreign key; rows persist | **Correct, and must stay that way.** An audit trail that deletes itself proves nothing |

So a deletion request satisfied the obvious way would report success while leaving every
transaction line, every uploaded document and every message body in place. That is a worse
outcome than not offering deletion, because it's an inaccurate response to a data subject.

**Minimum to build, in order:**

1. A deletion routine that covers **storage objects and the unparented tables**, not just the
   `leads` cascade — with `admin_audit_log` and `payments` explicitly excluded.
2. A scheduled job applying the §4 schedule, with a **legal-hold flag** that suspends it per person.
3. A consent/withdrawal ledger so a withdrawal is recorded rather than just actioned (already
   designed, not built — see `docs/consent-withdrawal.md`).
4. The specific period published on `/privacy`, replacing the placeholder that's there now.

**Data minimisation, while we're here.** Two things we collect that are worth challenging:
`employer_ref` is already optional and rarely needed — confirm it's ever used before keeping it.
And `whatsapp_messages` bodies are the only unbounded free-text store we have; a subbie will
eventually paste a UTR into a WhatsApp message, where it sits unencrypted. Worth a decision.

---

## 6. What to tell the subbie at the point of entry

Art. 13 requires this *at the time of collection*, not only in the policy — so it belongs on the
identity-capture screen itself, not behind a link. Draft copy, for Aaron and Rich to approve:

> **Why we need this, and how long we keep it**
>
> We need your UTR, National Insurance number, date of birth and address because HMRC requires
> them on your tax return — we can't file without them.
>
> We keep the records behind your claim for **six years** after the end of the tax year it covers.
> That's how long HMRC can ask questions about a return, so it's how long we need to be able to
> show our workings. After that we delete them.
>
> We'll also keep your name and mobile number so we can help you again next year. You can tell us
> to stop at any time, and you can ask us to delete your data — email hello@quibo.co.uk.

And the `/privacy` retention section should replace the current placeholder with the actual
schedule — at minimum the six-year figure and the shorter marketing window, because a policy
that says "only as long as necessary" tells a data subject nothing they can hold us to.

**Keep the two purposes visibly separate in the copy.** One sentence for the tax records with the
six-year figure, a separate sentence for staying in touch. If they read as one block, the
retention notice implies we keep their UTR to market to them.

---

## 7. Decisions needed

| # | Decision | Owner |
| --- | --- | --- |
| 1 | Confirm **six years from the end of the tax year** for return-supporting data | Aaron |
| 2 | Do we need the **source document images** for the full six years, or does a reconciled figure suffice? | Aaron |
| 3 | Approve the **24-month** commercial window and the minimal repeat-custom field set | Rich |
| 4 | Approve the point-of-entry wording in §6 | Aaron + Rich |
| 5 | Is `employer_ref` ever actually used? If not, stop collecting it | Aaron |
| 6 | Accept that deletion must be **built** before the promise on `/privacy` is honest | Rich |

Once 1 and 3 are settled, the published policy, the Plaid retention-policy commitment, and the
deletion job all take their numbers from the same place.

**Two adjacent items, flagged not resolved** — both outside what Aaron asked for, neither safe to
leave unexamined: whether a **DPIA** is required (financial data about individuals, plus AI
processing of it, both sit on the ICO's screening triggers), and whether Allen Living Limited's
**ICO data protection fee** registration is in place. Each is a short piece of work; neither
blocks this recommendation.

---

## Sources

- [Self-employed records: how long to keep your records](https://www.gov.uk/self-employed-records/how-long-to-keep-your-records) — GOV.UK
- [CH56100 — assessment time limits](https://www.gov.uk/hmrc-internal-manuals/compliance-handbook/ch56100) — HMRC Compliance Handbook
- [SACM12155 — overpayment relief: time limits](https://www.gov.uk/hmrc-internal-manuals/self-assessment-claims-manual/sacm12155) — HMRC Self Assessment Claims Manual
- Limitation Act 1980 s.5 (six years for a contract claim)
- UK GDPR Art. 5(1)(c) minimisation, Art. 5(1)(e) storage limitation, Art. 6 lawful basis, Art. 7(1) demonstrable consent, Art. 13 information at collection
- Internal: [`docs/consent-withdrawal.md`](consent-withdrawal.md), [`docs/anthropic-dpa.md`](anthropic-dpa.md), [`config/subprocessors.ts`](../config/subprocessors.ts)
