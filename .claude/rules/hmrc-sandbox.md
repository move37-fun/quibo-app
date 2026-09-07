---
paths:
  - "hmrc-sandbox-test/**"
  - "docs/hmrc-*.md"
---

# HMRC MTD ITSA — sandbox de-risking only (NOT an integration)

> Deep-reference detail moved out of [CLAUDE.md](../../CLAUDE.md) to keep it lean.
> Paths below are relative to this file (`.claude/rules/`), i.e. `../../` is the repo root.
> **Scoped:** the `paths` frontmatter means this file loads only when Claude works with the
> matching files, instead of in every session.

[hmrc-sandbox-test/](hmrc-sandbox-test/) is a **standalone** project (its own `package.json`, run with `tsx`) that probes the HMRC **sandbox** at `test-api.service.hmrc.gov.uk`. It is **not** wired into the app and adds no HMRC dependency to `quibo-app` — the app's HMRC surface stays entirely offline/paper (fill the official SA100/SA103S PDFs; the subbie files). Nothing here submits anything to HMRC.

- **What it answers:** can we read a subcontractor's data out of MTD ITSA — and is a failure "not subscribed" or "no data"? Those look alike, so `classify()` separates them: `403 RESOURCE_FORBIDDEN` = the app isn't subscribed in the Developer Hub; `404 MATCHING_RESOURCE_NOT_FOUND` **with** `X-CorrelationId` = the MTD service said "no data", which is a **pass**; the same 404 **without** it = the gateway rejected the path/`Accept` version.
- **Two OAuth flows, not interchangeable.** `client_credentials` gives an *application*-restricted token (Hello World, Create Test User, the fraud-prevention validator). Every **MTD ITSA endpoint is user-restricted** and needs the *authorization-code* grant — browser redirect, test-user sign-in, registered redirect URI. Using the first where the second is required returns `401 INCORRECT_ACCESS_TOKEN_TYPE`.
- **Fraud-prevention headers are a legal requirement** on every MTD IT call, and HMRC audits their **authenticity** for production approval. A CLI cannot honestly produce most of them, so each header carries a typed `provenance` (`browser`/`server`/`synthetic`) and every fabricated value is marked `// SYNTHETIC:` — `grep -rn SYNTHETIC hmrc-sandbox-test/lib/fraud-headers.ts`. **A `VALID_HEADERS` verdict means the format is right, not that the values are true.** Never lift that module into production unchanged.
- **Fully proven** as of 27 Jul 2026 — steps [1]–[11] return `ACCESS: PROVEN` (exit 0). The portal prerequisites (Business Details **v2.0** + CIS Deductions **v3.0** subscriptions, registered redirect URI) are all in place.
- **Most relevant API:** [CIS Deductions (MTD) v3.0](https://developer.service.hmrc.gov.uk/api-documentation/docs/api/service/cis-deductions-api/3.0) returns the deductions contractors already reported for a subcontractor — the input Quibo currently collects by manual statement upload. **Spiked and DEFERRED** — see [docs/hmrc-cis-deductions-api.md](docs/hmrc-cis-deductions-api.md).
- **Every MTD ITSA endpoint requires the taxpayer to be enrolled in MTD for Income Tax.** A non-enrolled test user completes OAuth *successfully*, receives full `read:self-assessment write:self-assessment` scope, and is only then refused `403 CLIENT_OR_AGENT_NOT_AUTHORISED` at the data call — so there is **no cheap eligibility pre-check**. MTD IT is mandated >£50k (Apr 2026), >£30k (Apr 2027), >£20k (Apr 2028); today that is **1 of 28 quibo-live leads**, and ~29% never qualify. The manual CIS upload therefore stays permanently.


## HMRC sandbox summary (from CLAUDE.md)

> Moved out of [CLAUDE.md](../../CLAUDE.md) on 7 Sep 2026 to get it under the ~40,000-char size at
> which a single loaded memory file warns. CLAUDE.md keeps the current state and the warnings; the
> detail lives here and loads with the code it describes.

[hmrc-sandbox-test/](hmrc-sandbox-test/) is a **standalone** project probing the HMRC **sandbox**. It is
**not** wired into the app and adds no HMRC dependency — the app's HMRC surface stays entirely offline/paper,
and nothing here submits anything to HMRC. **Never lift `lib/fraud-headers.ts` into production unchanged**:
fraud-prevention headers are a legal requirement whose authenticity HMRC audits, and a CLI cannot honestly
produce most of them (every fabricated value is marked `// SYNTHETIC:`). Because MTD IT is mandated only
above £50k/£30k/£20k, **the manual CIS upload stays permanently**.

> Full detail (flows, endpoints, stores, invariants) → [.claude/rules/hmrc-sandbox.md](.claude/rules/hmrc-sandbox.md) — loaded automatically when you work in these files.
