# CIS Deductions (MTD) API — replace the CIS statement upload?

> **Status:** spiked, **decision: DEFER**. **Date:** 2026-07-27.
> **Verdict:** the API works, but it requires the subcontractor to be **enrolled in MTD for
> Income Tax** — which today is **1 of Quibo's 28 leads**. Revisit at the **April 2027**
> threshold. Keep the manual CIS upload permanently: ~29% of leads never cross even the
> final 2028 threshold.
>
> Measured against the HMRC sandbox with
> [hmrc-sandbox-test/](../hmrc-sandbox-test/). Nothing was built; nothing is wired into the app.

## Why this exists

Quibo collects CIS deductions as **paper**: a tokenised link (`/upload/[token]` →
[cis_documents](../lib/cis-documents/store.ts)) where the subbie photographs their CIS
statements. The figure that reaches the return — SA103S **box 38** — is ultimately
self-reported.

HMRC publishes a
[CIS Deductions (MTD) v3.0 API](https://developer.service.hmrc.gov.uk/api-documentation/docs/api/service/cis-deductions-api/3.0)
that returns the deductions **contractors already reported to HMRC** via CIS300 — the same
number, from the authoritative source. If usable it would remove an intake step *and* upgrade
a self-reported figure to an official one.

This document answers whether we can use it. It does **not** build anything.

## What was measured

Two sandbox runs, same application, same code — differing only in the test user's enrolments.
Run 2 doubles as the control: it proves the harness works, so Run 1's refusal is attributable
to enrolment rather than drift.

| | Run 1 — **not** MTD-enrolled | Run 2 — MTD-enrolled |
| --- | --- | --- |
| `serviceNames` | `national-insurance`, `self-assessment` | + `mtd-income-tax` |
| NINO | `EM619547B` | `BN354297C` (`mtdItId=XVIT00589440435`) |
| OAuth sign-in | ✅ succeeded | ✅ succeeded |
| Granted scope | ✅ `read:self-assessment write:self-assessment` | ✅ same |
| Business Details | ❌ `403 CLIENT_OR_AGENT_NOT_AUTHORISED` | ✅ `200` |
| **CIS Deductions** | ❌ **`403 CLIENT_OR_AGENT_NOT_AUTHORISED`** | ✅ **`200`** |
| Verdict | `NOT PROVEN` | `ACCESS: PROVEN` |

The decision rule was **fixed before the runs**: a 403 for the non-enrolled user → DEFER; a
200 → re-open as a near-term augment, treated as weak evidence. It returned 403.

### The finding that matters

**Consent succeeds; the data call is what fails.** The non-enrolled test user completed the
entire Government Gateway journey and HMRC issued a token carrying full
`read:self-assessment write:self-assessment` scope. Only the *subsequent* API call was
refused. HMRC's own OpenAPI spec describes `CLIENT_OR_AGENT_NOT_AUTHORISED` as occurring when
*"the client is not subscribed to MTD"* — so this is the documented behaviour, now confirmed.

The consequence is a product problem, not just a technical one: **there is no cheap
eligibility pre-check**. We would walk a subbie through an HMRC sign-in and only then discover
we cannot help them.

## Who it could actually serve

MTD for Income Tax is mandated by *qualifying income* — gross self-employment and property
income **before** expenses — which is what `leads.income_band` approximates ("roughly what did
you earn under CIS?").

| Band | Leads | MTD IT mandated from | Usable today? |
| --- | --- | --- | --- |
| `£50k+` | **1** | Apr 2026 — in force | ✅ |
| `£35–50k` | 9 | Apr 2027 (>£30k) | ❌ |
| `£20–35k` | 10 | Apr 2027 in part, Apr 2028 (>£20k) for the rest | ❌ |
| `under_£20k` | 8 | **never** — below the final threshold | ❌ never |

n=28 (all quibo-live leads). So the API serves **~4% of the current base**, rising to roughly
**71% by April 2028** — and **~29% never**, unless they volunteer for MTD.

Caveats on this table: `income_band` is self-reported, coarse, and counts CIS income only, so
it understates anyone with additional property or non-CIS income. Directionally reliable, not
precise. Voluntary MTD sign-up also exists — but asking a subbie to join MTD in order to use
Quibo is a bigger ask than the upload it would replace.

## The payload, mapped to SA103S

Real sandbox response (`source=contractor`, trimmed):

```json
{
  "totalDeductionAmount": 300.22,
  "totalCostOfMaterials": 301.22,
  "totalGrossAmountPaid": 302.22,
  "cisDeductions": [{
    "fromDate": "2020-04-06", "toDate": "2021-04-05",
    "contractorName": "contractor Name", "employerRef": "123/AA12345",
    "totalDeductionAmount": 200.22,
    "periodData": [{
      "deductionFromDate": "2020-04-06", "deductionToDate": "2020-05-05",
      "deductionAmount": 203.22, "costOfMaterials": 204.22, "grossAmountPaid": 205.22,
      "submissionDate": "2021-03-11T16:38:57.489Z", "source": "contractor"
    }]
  }]
}
```

Against [config/hmrc-boxes.ts](../config/hmrc-boxes.ts):

| SA103S box | `hmrc-boxes.ts` key | API field | Usable? |
| --- | --- | --- | --- |
| **38** — CIS deducted | `cisDeducted` | `totalDeductionAmount` | ✅ direct |
| **9** — turnover | `turnover` | `totalGrossAmountPaid` | ⚠️ only if *all* income is CIS |
| **20** — allowable expenses | `totalAllowableExpenses` | `totalCostOfMaterials` (partial) | ❌ materials only — no tools, travel, insurance |
| **21** — net profit | `netProfit` | — | ❌ derived from box 20 |

So it supplies **one box outright (38)**, one conditionally (9), and cannot supply box 20 —
which is exactly the box that already blocks the paper return when expenses were defaulted
(`needsRealExpenses` in `deriveSa103sValues`). **This API does not close that gap.**

### Two traps found in the payload

1. **The top-level totals do not respond to the `source` filter.** `totalDeductionAmount`
   stayed `300.22` in both the `all` and `contractor` responses, even though `cisDeductions`
   shrank from two entries to one. It also doesn't equal the sum of the entries (200.22 +
   100.22 = 300.44). Reading the top-level total off a `source=contractor` call could
   therefore return a *blended* figure that silently includes customer-submitted data.
   This is canned sandbox data, so the numbers are arbitrary — but **any implementation must
   sum `periodData` itself rather than trust the top-level totals**, and re-verify against
   real data.
2. **`submissionId` appears only on `customer`-sourced periods**, never `contractor`-sourced
   ones. Consistent across both runs — contractor-reported entries aren't amendable by us.

Also note the sandbox returns 2020-21 dates regardless of the `taxYear` requested, and
`TAX_YEAR_RANGE_INVALID` limits retrieval to roughly the current year minus four.

## Scope — what this would and wouldn't replace

**Would** replace: the CIS-document path only — `/upload/[token]`, `cis_documents`, and the
CIS statement photos.

**Would not** replace: the **bank-statement upload**. CIS deductions are not expenses; box 20
still needs its own source. Anyone reading "the API replaces the upload" should read it as
"replaces *one of two* uploads, for the minority who qualify."

## Decision

**DEFER.** Not shelved — the mapping is sound and the access path is proven. It simply cannot
serve the customer base yet, and building it now would serve one lead while adding an OAuth
dependency, fraud-prevention-header obligations, and a consent journey with no eligibility
pre-check.

**Revisit when** the April 2027 threshold (>£30k) takes effect, which moves ~10 of 28 leads
into scope — or earlier if the paid cohort skews above £50k. At that point the open questions
are: whether contractor CIS300 filings are complete and timely enough to file from, and
whether the OAuth journey converts.

**Meanwhile:** the manual CIS upload stays, permanently. It is the only path that works for
the ~29% below every threshold.

## Reproducing

```bash
cd hmrc-sandbox-test
# The decisive test — expect 403 CLIENT_OR_AGENT_NOT_AUTHORISED at steps [7] and [8]:
HMRC_TEST_USER_SERVICES=national-insurance,self-assessment npm run fresh
# The control — expect ACCESS: PROVEN:
npm run fresh
# Contractor-reported deductions only (reuses the cached token, no sign-in):
HMRC_CIS_SOURCE=contractor npm start
```

Changing `HMRC_TEST_USER_SERVICES` invalidates the cached test user, so a run can never
silently reuse a user minted with different enrolments.
