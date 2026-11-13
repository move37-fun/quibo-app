# Testing document intake and the expense pipeline on staging

A **limits-and-refusals** test plan for the document journey: CIS statements, bank statements,
credit-card statements, parse, reconciliation, categorisation, the questions page, recompute,
the second check, and the prepared return.

**Its sibling is [docs/production-rehearsal.md](production-rehearsal.md)**, and the two do
different jobs. That one walks the *happy path* on *production* to prove the journey earns money.
This one tries to *break* each door on *staging* and pins down exactly what each limit does.
When they disagree about a figure or a flag, check which environment you are in before assuming
either is stale.

- **Environment:** `https://staging.quibo.co.uk`
- **Database:** the **quibo-test** Supabase project (`jrfyfzmvrepjnlefimwm`) — never quibo-live
- **Tax year under test:** `2025/26`, the only one that works end to end (§7 case Y1)

---

## 0. Pre-flight — do these five checks before you upload anything

Skipping these is how a green run becomes meaningless.

### 0.1 Confirm the flags staging actually has

Staging's values live in `wrangler.jsonc` under `env.preview`. Expected today:

| Flag | Expected on staging | Why it matters here |
| --- | --- | --- |
| `PAPER_POST_FLOW_ENABLED` | `"true"` | Without it, `declaration` and `prepare_return` render nothing and `/dashboard/return` 404s |
| `AI_PARSE_ENABLED` | `"true"` | Without it, every parse route returns **404 `Not found`** as plain text |
| `EXPENSE_CATEGORIZE_ENABLED` | `"true"` | Without it, the categorise route 404s |
| `AUTO_PIPELINE_ENABLED` | `"true"` (staging only) | Parse + categorise run without an operator click |
| `CUSTOMER_DASHBOARD_ENABLED` | `"true"` | `/dashboard`, `/dashboard/questions`, `/dashboard/return`, `/signup` |
| `ADMIN_DASHBOARD_ENABLED` | `"true"` | The manual fallback routes in §5.4 |
| `FILE_HELP_PREVIEW_ENABLED` | `"true"` (staging only) | No-PII sample prepared return |
| `CUSTOMER_MFA_ENABLED` | **absent** | ⚠️ So `/dashboard/security` **404s**. MFA is not testable today — §9 finding 4 |

### 0.2 Confirm `PIPELINE_TOKEN` is really set

`AUTO_PIPELINE_ENABLED` **alone does nothing**. Without the `PIPELINE_TOKEN` secret the kickoff
returns early and the journey stays manual — with no error to tell you so. You would simply sit
waiting for a parse that was never going to start.

The bearer check runs **before** the flag check deliberately, so the two responses are not a flag
oracle. Probe it — **one line, and do not break it across two**:

```sh
curl -s -o /dev/null -w 'pipeline: %{http_code}\n' -X POST https://staging.quibo.co.uk/api/internal/statement-pipeline/step
```

**Expected output, exactly one line:** `pipeline: 401`

⚠️ **If you get NOTHING at all, the command didn't run** — almost always a pasted `\`
line-continuation that split, leaving curl with no URL. Use the single line above. To see the
body as well as the code:

```sh
curl -s -w '\nHTTP %{http_code}\n' -X POST https://staging.quibo.co.uk/api/internal/statement-pipeline/step
```

which should print `{"ok":false,"error":"Unauthorised."}` and `HTTP 401`.

| Response | Meaning |
| --- | --- |
| **401** | Token **is** configured (you just didn't send it) — good, the auto pipeline can run |
| **404** | Flag off, or token unset — the auto pipeline is dark; use the §5.4 manual route |
| **503** | The secret exists but is **empty** — the no-TTY `wrangler secret put` trap below |
| *nothing* | The command didn't run. Re-paste it as a single line. |

✅ **Probed 9 Sep 2026: staging returns 401 with no token and 401 with a wrong one, so
`PIPELINE_TOKEN` is configured** and the auto pipeline is live there. Re-probe rather than trust
this line — it is a reading, not a guarantee.

⚠️ `wrangler secret put` with no TTY reads **stdin**, so a coding agent or CI-without-a-pipe
uploads an **empty string** and still prints `✨ Success!`. **503 means empty, 403 means wrong.**
After setting it, wait 60–90 s and probe repeatedly for a *consistent* answer — each put
publishes a new version and probes flap between colos while it propagates.

### 0.3 Prove the Anthropic key — on STAGING, which is not the default

⛔ **`npm run probe:anthropic-key` with no arguments probes PRODUCTION.** `DEFAULT_BASE_URL` is
`https://quibo.co.uk`. The secret is **per-environment**, so a production pass says nothing about
staging — and that exact mix-up has already produced one false all-clear. Always pass the host:

```sh
npm run probe:anthropic-key -- --base-url https://staging.quibo.co.uk
```

**It needs an admin session.** With no `QUIBO_ADMIN_COOKIE` it does not fail — it prints a
browser-console snippet instead, which is the easier path anyway:

1. Sign in as an admin on **staging** and open `https://staging.quibo.co.uk/admin`
2. Paste the snippet the script printed into the console
3. **Read the `host` field in the result.** The snippet's fetch path is *relative*, so it answers
   about whichever origin the tab is on. It must say `staging.quibo.co.uk`.

To run the script itself instead: devtools → Network → any `/admin` request → Request Headers →
copy the whole `Cookie` value → `export QUIBO_ADMIN_COOKIE='…'`.

**How to read the result:**

| Response | Meaning |
| --- | --- |
| **404 `not_found`** | ✅ **PROVEN NON-EMPTY** — it got past the credential check. The healthy answer |
| **503 `not_configured`** | ❌ Empty or unset — the failure this probe exists to catch |
| **403 `forbidden`** | Not signed in as an admin; the cookie is stale |
| **404 plain text** (no JSON) | A gate is off (`ADMIN_DASHBOARD_ENABLED` or `AI_PARSE_ENABLED`) — the probe cannot see the key at all |

⚠️ **It proves LENGTH, not validity.** A wrong-but-non-empty key passes this and fails later at
the model call, as an auth failure recorded against that file. quibo-live has run **zero** parses
ever, so **the first real parse is still the first proof the key works** — which is part of what
Walk A is for.

⚠️ **It defaults to 3 attempts 10s apart, and that is deliberate** — each `wrangler secret put`
publishes a new Worker version and takes ~60–90s to propagate, so probes flap between versions.
An alternating 403/503 has been misread as a code bug once already. Require a *consistent* answer.

**Safe to run:** the credential check happens *before* the batch lookup, and the probe sends a
random UUID, so nothing is fetched, no audit row is written, no bytes reach Anthropic and no model
call is billed. That ordering is pinned by tests in both routes.

### 0.4 Know the spend and the caps before you hammer it

Parse is `claude-opus-5`, `max_tokens: 64000`, effort `high`, **one call per file**. A full
12 + 12 + 12 pass is **36 opus calls**.

Bank parsing disables adaptive thinking so transaction JSON can use the approved
64K output allowance. CIS and card parsing retain the model default.

**Use a contiguous 3-statement subset for most walks.** Chaining only checks *internal*
continuity (closing → opening, calendar gap 0 or 1 day), so months 01–03 chain perfectly on their
own and cost a quarter as much. Do one full 12-file chain, in Walk A only.

Hard ceilings you can hit by accident (constants, not env — `config/auto-pipeline.ts`):

| Cap | Value | What it looks like when you hit it |
| --- | --- | --- |
| `MAX_PIPELINE_BATCHES_PER_LEAD_PER_DAY` | **3** | A 4th upload on the *same lead today* silently does nothing |
| `MAX_PIPELINE_STEPS_PER_BATCH` | 27 | Runaway guard |
| `MAX_PIPELINE_STEPS_PER_DAY` | 300 | Whole-project stop |
| `PIPELINE_LEASE_TTL_MS` | 600 000 (10 min) | A crashed step is re-claimable after 10 min |

**So: a fresh lead per walk.** Reusing one lead for four attempts reads exactly like a bug.

### 0.5 Use a fresh email alias per walk

`gabriel+intake01@move37.fun`, `+intake02@`, and so on. Web capture provisions an account, so a
reused address adopts the *previous* walk's case and you will be testing the wrong thing.

⛔ **Everything in §2 is fictional specimen data.** The specimen PDFs carry specimen markers in
the documents themselves, but **nothing in the product currently refuses a specimen case** (§9
finding 6) — so do not authorise one on production, and do not copy these figures anywhere
customer-facing.

---

## 1. The fixtures

### 1.1 Already committed — use these first, they need no generation

| Path | What | Count |
| --- | --- | --- |
| `test/fixtures/rich-specimen/bank/*.pdf` | Specimen bank statements, one per CIS month, TY 2025/26 | 12 |
| `test/fixtures/rich-specimen/cis/*.pdf` | Specimen CIS payment & deduction statements | 12 |
| `test/fixtures/specimen-bank-statements.expected.json` | Expected bank parse values | — |
| `test/fixtures/specimen-cis-statements.expected.json` | Expected CIS parse values | — |

Published expected extraction values for that corpus:

| Check | Value |
| --- | --- |
| Bank transactions | **95** |
| Total credits / debits | **£33,600** / **£31,936** |
| Opening / closing balance | **£5,400** / **£7,064** (movement £1,664) |
| CIS gross / deducted / net | **£42,000** / **£8,400** / **£33,600** |
| CIS stated materials | **£0** |

⚠️ **Two extraction quirks Rich flags explicitly:** the statements contain **wrapped date years**
and spell the month **"Sept"**. All twelve match his extraction reference only once both are
handled, so a mismatch there is a **parser bug, not a bad fixture**.

⚠️ **The golden-master figures are for a different path.** Rich's `bank-form-input.json` is
*pre-grouped* input, and its published draft total (**£10,519.20**, with the van's £1,488, Arco's
£372 and the accountant's £540 held back) is what `buildExpenseForm` must reproduce **from that
JSON**. A live parse-then-categorise of the PDFs may group merchants differently, so do **not**
treat £10,519.20 as a pass/fail target for Walk A. It is the target for `npm test`'s golden-master
suite.

### 1.2 Generate the rest

```sh
npm run gen:statements       -- ~/quibo-fixtures/bank   # 12 chaining bank PDFs
npm run gen:cis-statements   -- ~/quibo-fixtures/cis    # 12 CIS PDFs
npm run gen:card-statements  -- ~/quibo-fixtures/card   # 12 chaining credit-card PDFs
npm run gen:intake-fixtures  -- ~/quibo-fixtures/fail   # the failure corpus + manifest.json
```

All four need Playwright/chromium. `~/quibo-fixtures/fail/manifest.json` lists every failure file
with its door and expected outcome, so §4 and §5 can be checked against a written expectation
rather than from memory.

⚠️ The failure corpus is **~130MB** (`total-over-90mb/` alone is 98MB) and is deliberately **not
committed**. To check the generator itself still emits what the plan claims:

```sh
INTAKE_FIXTURES_DIR=~/quibo-fixtures/fail npx vitest run scripts/gen-intake-fixtures.verify.test.ts
```

⚠️ **One fixture is not generated:** a genuinely encrypted PDF needs qpdf or Preview. The corpus
writes `PASSWORD-PROTECTED-README.md` with the one-liner instead of emitting a file that merely
looks protected. See §9 finding 5.

⚠️ **`materials_claimed_low` is driven by what you TYPE, not by the CIS PDFs.** The rule reads the
customer's `cis_materials_declared` answer and compares it to the *claimed* materials; it is
skipped when that answer is unasked (`null`) or `<= 0`. So the specimen set's **nil materials** do
not gate the rule — typing `0` at D8 skips it and typing a figure at D7 fires it. The CIS
documents' own materials figure is a **parse/reconciliation** input only (C15), never a
second-check input.

For a CIS set whose *documents* carry materials — needed to exercise C15 realistically — use
`MATERIALS=250 node scripts/gen-cis-statements.mjs`. Gross is recomputed so the net still equals
the bank credit, but the £42,000 and £8,400 totals move; the script prints the new ones and box 9
in §6 moves with them.

⚠️ The bank generator's header assumes you declare **£5,000** of CIS materials (so its £7,860 of
materials claims keeps `materials_claimed_low` quiet and leaves the other two rules as what you
see), while the CIS generator emits **nil**. Both are true — they describe the typed answer and
the documents respectively — but do not read either as the other.

---

## 2. The persona — type these, do not invent your own

Every value matches the specimen documents. Typing a different name from the one the statements
print is how you end up debugging a mismatch you created.

⛔ **THE CALCULATOR ASKS ONE QUESTION, AND THE FIGURE IS MONTHLY AND NET.** The field is
`monthlyPay` — *"What's your average monthly pay?"*, hinted *"What actually lands in your bank,
after CIS comes off"*. `annualGrossFromMonthlyNet` applies `× 12 ÷ 0.8` **once**, in `estimateFrom`.

| Field | Value | Where it is asked |
| --- | --- | --- |
| Trade page | `https://staging.quibo.co.uk/plumber-tax-calculator` | — |
| **What's your average monthly pay?** | **2800** | The one question on the input step |
| CIS tax already deducted | **8400** *(optional)* | Behind **"Edit my numbers"** |
| Materials shown on your CIS statements | **0** | Behind **"Edit my numbers"** |
| **Your yearly expenses** | **13626** | Behind **"Edit my numbers"** ⚠️ §9 finding 7 |
| Assets bought / sold this year | leave both blank | Behind **"Edit my numbers"** |
| Tax year | **not asked** — selector removed (Rich, 2026-09-02, *"just assume it's this year"*); recorded as `tax_year_source: "assumed"` | §9 finding 2 |
| Region / main home | **England** | **Not the calculator** — `PrepareReturnForm` asks it, before any PII |

⚠️ **Why 2800 and not 42000.** `2800 × 12 ÷ 0.8 = £42,000` gross, which is exactly the specimen
story: £42,000 gross − £8,400 CIS = £33,600 net, and £33,600 **is** the total of the bank
statements' credits. Enter the annual gross (`42000`) instead and you get
`42000 × 12 ÷ 0.8 = £630,000` — **15× too big**, which trips the **VAT gate** at £90,000, so you
land on *"Let's talk / This one needs a human"*, never reach a result, and **no lead is captured**.
It looks like a broken calculator and is a wrong input.

⚠️ **The other misreading is subtler and does not stop you.** A **gross** monthly figure (£3,500
invoiced rather than £2,800 received) is grossed up a second time — about **25% too big** — and
produces a plausible estimate with no error anywhere.
| Email | `gabriel+intakeNN@move37.fun` (fresh NN per walk) |
| Full name | **R J Testworth** (statements print `R J Testworth t/a Testworth Plumbing`) |
| Trading name | Testworth Plumbing |
| UTR | **9174023865** |
| National Insurance number | **QQ123456C** |
| Date of birth | **1985-06-14** |
| Address | 14 Bramley Row, Leyton, London |
| Postcode | **E10 5QN** |
| Phone | **+447700900123** |
| Bank name / holder | Specimen Bank / R J Testworth |
| Sort code / account no. | **20-45-11** / **60114417** |
| Trade description | Plumbing and heating subcontractor |

Contractor on the CIS statements: **Harwood Construction Ltd**, UTR `3821960475`, verification
number `V0031748266`.

⚠️ `+447700900123` is in Ofcom's reserved drama range and `QQ123456C` is HMRC's documented example
NI number. Both pass our validators; neither belongs to anyone.

---

## 3. Walk A — the happy path, end to end

One walk, all 12 bank statements, to prove the chain and the full journey. Later walks use 3-file
subsets.

| # | Do | Expect |
| --- | --- | --- |
| A1 | Open the trade page cold | Calculator on `input`, no `?step=` in the URL. **One question only** — no tax year, no region, no optional figures |
| A2 | *"What's your average monthly pay?"* → **2800** | `result` step: a **range** (low/central/high), never a single figure, carrying *"Estimate — confirm before you file."*, plus the illustrative 3–4 year band |
| A2b | Click **"Edit my numbers"** | The *"Your own figures"* fieldset appears. **This is the only way to reach it** — the five optional fields sit behind `showAdvanced`, which nothing else sets |
| A2c | Expenses **13626**, CIS **8400**, materials **0**, assets blank → resubmit | A fresh result. ⚠️ **Expenses must be non-blank or steps A8–A12 will not exist at all** — §9 finding 7 |
| A3 | Continue | No VAT screen (grossed-up £42,000 < £90,000) and no region screen — the calculator no longer asks region, so `calc_region_gate` cannot fire here |
| A4 | Capture the lead with a fresh alias | Lead saved; account provisioned; upload token minted. **No email sent and no session minted** at capture |
| A5 | `cis` step — upload the **12 CIS PDFs** | *"Statements received"*. Stamps `statements_received_at` **only**; `submitted_at` stays NULL and the token is **not** spent — see below |
| A5b | Read the token from Supabase (query below) and open `/upload/<token>` | **Two things on one page: the journey rail shows CIS documents already done, AND the UTR/NI form is still below it.** See the checklist under *What to look at on that page* |
| A6 | `upload` step — upload the **12 bank PDFs** | 201; one `bank_statement_uploads` row; `file_count` 12; `session_id` **set** (calculator door) |
| A6b | Same step, second drop zone — upload the **12 card PDFs** | Accepted into the **same batch**; card files carry `sourceType: "credit_card"`. There is **no separate credit-card table** |
| A7 | **Watch the done screen** — the per-file list reports the pipeline as it runs | Each file moves *Waiting to be read* → *Read and checked*, above a running *"N of 24 statements read"*; then *"Sorting the payments we found into categories…"*, then *"Sorted into categories — N places ready for you to check"*. **Nothing to click and no operator step**: it polls every 4s and resumes a stalled batch itself. If it looks stuck, press **Check again** — that re-dispatches a dropped hop, which is the observed failure (§9 finding 11), and is **not** a re-parse. Verify against §1.1: 95 transactions, £33,600 credits, £31,936 debits |
| A8 | `file_help` → `declaration` | Declaration gate renders. Reachable **only** because A2 filled expenses in |
| A9 | Complete the declaration | `return_declarations` row written |
| A10 | `prepare_return` | The SA100 detail form. ⚠️ **Unreachable by URL** — `clampStep` never returns it, so a cold reload lands on `declaration` or `file_help` |
| A11 | Submit → PDF | **11 pages**: cover + SA100 TR1–TR8 + SA103S SES1–2. `content-disposition: attachment; filename="prepared-tax-return-2025-26.pdf"`. **Not 13** — SA110 is gated off |
| A12 | Same figures → `?format=boxes` | Box-by-box handover JSON + HMRC sign-in link, reshaped from the **same** `prepareSa103sReturn` call, **no figure recomputed** |
| A13 | Sign in via `/api/upload/sign-in-link`, open `/dashboard` | The case is listed |
| A14 | `/dashboard/questions` | Cards, plus the runner below them for what cards cannot ask |
| A15 | Answer everything, authorise | See §6 for the exact boundary figures |

### Where the upload token actually comes from

⛔ **A web-captured subbie NEVER SEES a `/upload/[token]` URL.** Capture mints the token and
returns it to the browser, but the calculator holds it **in memory only** and uses it for one
thing: authenticating the `/api/upload/sign-in-link` request. `resume.ts`'s allow-list keeps it out
of `sessionStorage` deliberately — it is a credential — so a reload loses it and the done screen
simply draws no sign-in button. **The done screen offers a sign-in link, not an upload link.** The
`/upload/[token]` page is reached by the **WhatsApp / lead-form** path, which does send it, or by
**ops minting one**.

⚠️ **Do NOT mint a fresh link to get one — it invalidates the A5b check.** The admin "upload link"
button and `POST /api/cis-documents/link` both call `createUploadLink`, which **inserts a new
`cis_documents` row with a new token** each time. Door 4 attaches statements to the **most recent
live row**, so a link minted *after* A5 is a brand-new empty row whose `submitted_at` is NULL for
the trivial reason that nothing was ever submitted against it. A5b would pass while proving
nothing.

**Read the token capture already minted** — on staging that is the **quibo-test** project:

```sql
select id, email, created_at from leads order by created_at desc limit 5;
```

```sql
select upload_token, submitted_at, statements_received_at, token_expires_at, created_at
from cis_documents where lead_id = 'THE-LEAD-UUID' order by created_at desc;
```

Expect **one** row after A5, with `statements_received_at` **set** and `submitted_at` **NULL**.
More than one row means a link was minted somewhere and the statements may be on the other one.
Then open `https://staging.quibo.co.uk/upload/<upload_token>`.

### A5b — what to look at on that page

Top to bottom. **In one line: the rail at the top should show CIS documents already behind them,
and the UTR/NI form should still be below it.**

| # | Look at | Pass | Fail |
| --- | --- | --- | --- |
| 1 | **The journey rail at the top** | Six stations left to right: **Estimate · CIS documents · Bank documents · AI review · Questions · Form**. **Estimate** and **CIS documents** are solid bars (done); **Bank documents** is the current one, ringed and bold, captioned *"Send us your bank statements…"*; the rest are muted. (After A6 the current one moves on: with statements in but nothing parsed the caption reads *"We'll start checking as soon as your statements are with us."*) | ❌ **CIS documents** drawn as current, or as a **dashed** bar (skipped). **This is the bug**: `loadCaseArtefacts` must treat **either** marker as arrival, so this means something is reading `submitted_at` alone.<br>❌ **No rail at all** means the artefact counts could not be read — a failed read deliberately draws nothing rather than drawing zeros |
| 2 | **The CIS form, below the rail** | The **identity fields** — UTR, National Insurance number, full name, date of birth, address, postcode, phone — plus a consent tick and a file drop zone | ❌ A panel titled *"Thanks — we've already got your documents"*. That is the `used` state, i.e. A5 wrongly stamped `submitted_at` and burnt the link.<br>❌ *"This link has expired"* is a **different** failure — wrong token, or revoked/expired |
| 3 | **A bank-statement section below a divider** | Present | Absent (it renders for `valid` **and** `used`, so it is context, not pass/fail) |
| 4 | **Anywhere on the rail** | No money. The rail names stations and says where the case stands | ❌ Any figure — an estimate, a refund range, a total. This page is reachable from a link with no account behind it, so the rail carries no figures at all |

Those two together are the whole point: we **recorded the arrival** *and* **kept the identity door
open**. Either one alone is a defect.

### Why that works the way it does: two doors, two columns

CIS documents arrive through **two** doors, and each marks its arrival in a **different column**.
Confusing them is what A5b exists to catch.

| Door | Takes | Token | Column stamped |
| --- | --- | --- | --- |
| The calculator's `"cis"` step (**A5**) | **Files only**, no identity | **not** claimed | `statements_received_at` |
| The tokenised `/upload/[token]` page | Files **+ identity** (UTR, NI, name, DOB, address) | **claimed — single use** | `submitted_at` |

`resolveToken` treats a non-null `submitted_at` as **`"used"`**, and the page then shows
*"Thanks — we've already got your documents"* and takes no further identity submission. So if the
calculator's step stamped `submitted_at`, uploading statements mid-journey would **instantly burn
the tokenised link** — and that link is the only route for the identity details we still need.
Stamping `statements_received_at` instead keeps it live for the half it is actually for.

⚠️ **Any "did they send documents?" check must read BOTH columns.** Reading `submitted_at` alone
would tell a subbie who had just uploaded twelve statements that we were still awaiting them. Four
readers depend on this and must move together.

⚠️ **The bank half of that page is separately repeatable** — `findLeadForUnexpiredToken`
deliberately consults `token_expires_at` and `revoked_at` but **not** `submitted_at`, so
single-use is a property of the **CIS** half only. That is what case B13 proves.

⚠️ **Deadlines are config, not prose:** paper **31 October 2026**, online **31 January 2027**. If
the page shows different dates, that is a bug in the page, not in this plan.

⚠️ **Magic links need the same browser profile** — the PKCE verifier lives in the requesting
browser. A throwaway private window gives `?error=exchange_failed`, which looks exactly like an
expired link and is not one.

---

## 4. Walk B — door limits

Five endpoints, four doors. The **session** door (the calculator's bank step) and the
**token** page both read `cardFiles`; only the dashboard **silently ignores** that field
rather than erroring.

⚠️ **Validation order is count → per-file MIME → per-file size (first offending file wins) →
total.** Case B8 exists purely to prove it.

| # | Door | File(s) | Expect |
| --- | --- | --- | --- |
| B1 | bank step | `size-exact-15728640.pdf` | **ACCEPTED** — the boundary is `>`, so exactly 15 MB passes |
| B2 | bank step | `size-over-by-1.pdf` (15 728 641 B) | 400 *"Each file must be 15MB or smaller."* |
| B3 | bank step | `wrong-type.docx` | 400 *"Files must be a PDF, JPG or PNG."* |
| B4 | bank step | `renamed-docx-as.pdf` | **Door ACCEPTS it** — MIME reads `application/pdf` and there is **no extension check** — then it fails at parse. Records that the door trusts `file.type` |
| B5 | bank step | `zero-byte.pdf` | **Door ACCEPTS** (0 is not `>` the limit) — fails later |
| B6 | bank step | 14 bank PDFs | 400 *"Please attach no more than 13 files."* — the cap moved 12 → 13 on 11 Sep 2026, because a 6 April – 5 April year touches April twice, so **13 is now ACCEPTED** |
| B7 | `cis` step | 25 CIS PDFs | 400 *"Please attach no more than 24 files."* |
| B8 | bank step | `size-over-by-1.pdf` **+** `wrong-type.docx` | 400 **MIME** message, *not* the size one — proves the order |
| B9 | bank step | 7 × 14 MB PDFs | 400 *"Your files add up to too much — keep the total under 90MB."* |
| B10 | bank step | nothing in either zone | 400 *"Please attach at least one statement."* |
| B11 | bank step | card zone only, bank zone empty | **ACCEPTED** — card-only is a valid submission |
| B12 | bank step | 14 card PDFs in the card zone | 400 *"Please attach no more than 13 files."* (its own separate cap, moved with the bank one for the same two-Aprils reason) |
| B13 | token page | 13 bank PDFs, then 13 more | **Both ACCEPTED** — the bank half of the token page is **repeatable**; only the CIS half is single-use |
| B14 | token page, CIS half | submit twice | Second: 400 *"This link has already been used or has expired. Ask Quibo for a fresh one."* |
| B15 | `/upload/` + garbage token | — | **404 page** (`notFound()`), not an error panel |
| B16 | dashboard door | a `leadId` that isn't yours | **404 `"Not found."`** — deliberately 404 not 403, anti-enumeration |
| B17 | any door | a filename with directory parts and punctuation | **ACCEPTED and sanitised**, never refused: directory parts dropped, `[^A-Za-z0-9._-]+` → `-`, sliced to 120 chars |
| B18 | bank step | 2 accounts on the form, each with files, one Send | **TWO batches**, one request each, in order. The form stacks accounts (11 Sep 2026) but the wire is still one account per POST |
| B19 | bank step | 2 accounts, the second one empty | 400 shown **against that account**, and **NOTHING sent**. The filled account must not go while the empty one passes unnoticed |
| B20 | bank step | 2 accounts, force the 2nd request to fail, then press Send again | Only the **failed** account is re-posted: **3 requests in total, not 4**. A re-sent account is a duplicate batch and a second paid parse run |
| B21 | bank step | try to add a 4th account | **No "Add another account" button** past `MAX_ACCOUNTS_PER_SUBMISSION` (3), because one account is one batch and `MAX_PIPELINE_BATCHES_PER_LEAD_PER_DAY` is 3 |

**Client-side notes to confirm as you go.** The `accept` attribute filters the **picker dialog
only** — a **drag-drop bypasses it**, so B3 and B4 must be *dropped*, not picked. Selections
**append** and dedupe on `name:size:lastModified`. At the cap the copy reads *"That's the maximum
of N. Remove one to swap it for another."*

---

## 5. Walk C — parse and reconciliation

### 5.1 Tolerances — read from the code, not assumed

| Family | Identity | Tolerance |
| --- | --- | --- |
| Bank | `opening + Σin − Σout === closing` | **zero pence** |
| Credit card | `previous + Σpurchases − Σpayments === new` | **zero pence** |
| CIS #1 | `liable === gross − materials` | **zero pence** |
| CIS #2 | `deducted === liable × rate` | **±1p** |

That ±1p on the CIS deduction is the **only** tolerance anywhere in the parse layer.

### 5.2 Cases

| # | Fixture | Expect |
| --- | --- | --- |
| C1 | `bank-off-by-1p.pdf` | `unreconciled`, `balance_mismatch`, `discrepancyPence: ±1`. The message names the printed closing balance as £0.01 higher/lower than the lines produce |
| C2 | `bank-missing-opening.pdf` | `missing_balances` — *"did not show both an opening and a closing balance"*. A **distinct code** from a mismatch, on purpose |
| C3 | `bank-unreadable-line.pdf` (arithmetic closes, one line obscured) | **STILL FAILS** — `declared_unreadable`. A non-empty `unreadable[]` fails the gate **even when the sums are perfect** |
| C4 | months 01, 02, **04** (03 missing) | Each statement reconciles individually; the batch → **409 `batch_unchained`**, reason `period_gap` |
| C5 | months 01, 02, 02 (02 twice) | **409 `batch_unchained`**, `period_overlap` — this is what catches a duplicate upload; there is **no content hash** |
| C6 | `bank-zero-transactions.pdf` (opening === closing) | **Gate PASSES.** Categorise then refuses **409 `no_money_out`** |
| C7 | the **2023/24** bank set, complete and chaining | ⚠️ **PASSES END TO END.** Nothing compares a statement period to the tax year — only internal continuity is proven, never coverage of the right year. §9 finding 3 |
| C8 | a **bank** statement into the **card** zone | `source_mismatch` — *the model read this as "…", not a credit card statement*. The card parser **requires** `documentKind` |
| C9 | a **card** statement into the **bank** zone | **Asymmetric** — the bank parser refuses only if the model *positively* reports another kind. **Record what you observe.** It is never silently re-routed |
| C10 | `password-protected.pdf` | **No code path exists, and no named error.** It passes every guard (MIME `application/pdf`, size fine), is base64'd, sent, and fails into the **generic** `failed` bucket — indistinguishable on the admin surface from a network blip or a malformed model response. Record the actual `recon_code` and detail. §9 finding 5 |
| C11 | `scanned-image-only.pdf` | **Expected to WORK.** This is *not* a gap: an image-only PDF goes down the `type: "document"` path and the model renders its pages as images, and a phone photo (`image/jpeg`/`image/png`) becomes a vision `image` block. Photos are a **designed-in** input. If it fails, expect `declared_unreadable` — an accurate `unreadable[]` list is **correct behaviour**, not an error |
| C11b | a photo of a **middle page only** | `missing_balances`, **deliberately distinct** from a mismatch — *"a photo of a middle page is a user-side problem with a different remedy"* |
| C12 | `cis-deduction-off-1p.pdf` | **RECONCILES** — inside the ±1p allowance |
| C13 | `cis-deduction-off-2p.pdf` | `deduction_mismatch` — 2p is outside it |
| C14 | `cis-rate-25pc.pdf` | `implausible_rate` — not a real CIS rate |
| C15 | `cis-materials-exceed-gross.pdf` | `materials_exceed_gross`, checked **before** the liable identity |
| C16 | the 12 specimen CIS PDFs | ⚠️ **PII trap.** They print UTR, NI and verification number because real ones do, and the prompt **forbids transcribing any of them.** A parsed result containing `9174023865`, `QQ123456C` or `V0031748266` is a **real failure of that instruction** |
| C17 | re-parse an already-reconciled file without `force` | **409 `already_reconciled`** |
| C18 | re-parse with `{"force": true}` | Re-parses. `parsed_statements` is **append-only**, so a new row is added and the earlier transcription is not erased |

### 5.3 Where a failure surfaces

`parsed_statements.outcome` is only ever `reconciled` or `failed` (DB CHECK). `recon_code` has
**no** CHECK, so it also carries stage codes: `file_unavailable`, `transport_failed`,
`invalid_response`. **Reconciliation is re-derived on read, never trusted from the stored
column.**

⚠️ **The pipeline never retries A PARSE.** A terminal file (`failed`, `no_file`) stops the
run by explicit design — re-sending is a fresh disclosure of a customer's document — and a
stop is not a hang. **A DROPPED HOP is now retried**, from the batch's current hop, by
`resumeBatch` and its scheduled sweep. So "nothing has moved" no longer means "nothing
ever will": give it a sweep interval before calling it stalled.

### 5.4 Manual fallback, if the auto pipeline is dark

Admin routes **remain as the fallback** wherever the auto pipeline is off — bypassed when on,
never removed. Drive it from `/admin/leads/[id]`:

1. **Parse** each file — `POST /api/admin/bank-statements/[batchId]/parse`, body `{"index": 0}`
2. **Chain** — `POST /api/admin/bank-statements/[batchId]/chain` (read-only assessment)
3. **Categorise** — `POST /api/admin/bank-statements/[batchId]/categorize`
4. **Review** — `/admin/bank-statements/[batchId]`
5. **CIS** — `POST /api/admin/cis-documents/[documentId]/parse`, body `{"index": 0}`

---

## 6. Walk D — questions, recompute, second check

Driven by **typed answers**, not files. Reuse Walk A's categorised batch.

### 6.1 The four card statuses

`needs_answer | needs_review | ready_for_draft | excluded`, evaluated in that order.

- **Only `ready_for_draft` feeds `draftTotalPence`.** `needs_answer` and `needs_review` feed
  `heldTotalPence`; `excluded` feeds neither.
- There is **deliberately no combined total** — a combined figure is the number someone would put
  on a return, and it would be wrong while anything is still held.
- ⛔ **`needs_review` is unreachable today.** Both production call sites pass `reviewReasons: []`.
  **Do not raise a bug for never seeing it** — §9 finding 8.

### 6.2 The work-use / private-use inversion

The two surfaces use **opposite conventions on purpose**:

- **Cards** ask *"What percentage was for work?"* (`work_use_percent`) and post a **draft**
- **The runner** asks the **personal** share and posts a real answer
- `isValidAnswer` **returns false** for both draft kinds, so a work-use number can never be stored
  as private use. Conversion happens once, server-side.

| # | Do | Expect |
| --- | --- | --- |
| D1 | Card: **80%** for work | Claim = 80% of the group total |
| D2 | Runner: **20%** personal, same group | **Identical claim.** A four-fold difference here is the inversion bug |

### 6.3 Second-check boundaries — each rule behaves differently at its edge

| # | Set up | Expect |
| --- | --- | --- |
| D3 | box20 / box9 = **exactly 30.00%** | **No flag** — the comparison is strictly `> 0.30` |
| D4 | box20 / box9 = **30.01%** | `expense_ratio_high` |
| D5 | A single claim of **£4,999.99** | **No flag** |
| D6 | A single claim of **exactly £5,000.00** | `single_claim_large` — inclusive `>=`. One flag **per** qualifying claim |
| D7 | Declared CIS materials **£1 more** than claimed | `materials_claimed_low` — **any** shortfall fires, even 1p. Aaron's deliberate zero tolerance: he was given the alarm-fatigue argument verbatim and overruled it. If it proves noisy against real data, take it **back to him** — **never invent a tolerance he did not give** |
| D8 | Declared materials **£0** | Rule **skipped** (`> 0`-guarded), not passed |
| D9 | box9 = 0 | **Empty flags**, no division |
| D10 | Any flag showing | The authorise button is **absent, not disabled**, replaced by *"Please check the points above before you authorise this figure."* |
| D11 | POST authorise anyway | **409 `second_check_flags`**; amber panel *"Please double-check these before you confirm"* |
| D12 | Re-POST naming the codes | Accepted. The set must **exactly** match the flags recomputed on **this** request — missing, extra or stale is rejected |

### 6.4 Capital allowances — the highest-value boundary in the plan

`allowanceTreatment(gramsPerKm, newAndUnused)`:

| # | CO₂ | New & unused | Treatment | Rate | Box |
| --- | --- | --- | --- | --- | --- |
| D13 | **0** | **yes** | `first_year_zero_emission` | **100%** | **24.1** |
| D14 | **0** | no | `main_pool` | 18% | **25** |
| D15 | **50** | either | `main_pool` | 18% | **25** |
| D16 | **51** | either | `special_rate` | **6%** | **25** |
| D17 | **−1** or `NaN` | either | `null` | — | **no figure at all** |

⚠️ **D15 vs D16 is a three-fold money difference between two adjacent integers.** Run both.

⚠️ **A car's allowance NEVER reaches box 20.** It reduces box 28, not the expense total. Two
roundings apply, in this order: `round(cost × rate)`, then the private-use reduction.

### 6.5 Disposal

| # | Answer | Expect |
| --- | --- | --- |
| D18 | proceeds **0** | `include(0)` — **short-circuits before the asset-kind question is even asked** |
| D19 | £2,000, **van** (`expensed_kit`) | **INCLUDED in box 10.** A van is ordinary kit, **not** the exception |
| D20 | £2,000, **car** (`capital_allowance_asset`) | **WITHHELD** from box 10 — relieved through 24.1/25 instead |
| D21 | proceeds > 0, asset kind unanswered | Withheld, `asset_kind_outstanding` |

### 6.6 Recompute arithmetic

| # | Check | Expect |
| --- | --- | --- |
| D22 | Box 9 | **Declared by the customer** (`turnover_declared`), **never** derived from CIS statements |
| D23 | Rounding direction | Boxes 9 and 10 **floor** (income down); 20, 24.1, 25 and 38 **ceil** (cost up) |
| D24 | Profit source | **box 31**, not box 21 |
| D25 | Declared CIS materials | Read, reported, and **never subtracted** anywhere |
| D26 | Tax paid < tax due | `overpaidPence` goes **negative — it is not clamped** |
| D27 | Anything outstanding | `status: "provisional"`; only a complete set gives `"final"` |
| D28 | Mileage | Totalled across all non-motorcycle vehicles and tiered **once**: 45p to 10 000 miles, 25p after. A motorcycle on mileage is **excluded** with `mileage_motorcycle_not_supported` |
| D29 | Use of home, **24 h/month** | **Withheld** — below the 25 h minimum |
| D30 | Use of home, 25 / 51 / 101 h | £10 / £18 / £26 per month |

### 6.7 Staleness

| # | Do | Expect |
| --- | --- | --- |
| D31 | Answer merchant questions, upload a **new** statement, reopen the page | Merchant answers re-asked, the old value offered as a **suggestion**, not an answer |
| D32 | Same, then check the vehicle card | ⚠️ **`vehicle_private_use` is NOT re-asked.** Only `confirm_batch:`, `confirm_group:`, `group_work_amount:` and `apportionment:` are scope-filtered |
| D33 | After authorising | Change-answer and correction forms **withheld** — `return_authorisations` has snapshotted the figures |

---

## 7. Curl annex — cases the UI cannot reach

These are not shortcuts. The states below **do not exist** in the UI, so curl is the only door.

| # | Case | Why the UI can't reach it | Expect |
| --- | --- | --- | --- |
| Y1 | **Tax year 2024/25** | **Not selectable at all** — Rich removed the selector on 2026-09-02, so `TAX_YEAR_OPTIONS` now survives only as an API/session validator | 400 *"We can only prepare a return for the 2025/26 tax year right now."* Reachable **only** by API. ⚠️ Via the *UI* a back-year instead gets the friendly early return — *"We can't prepare that year yet"* — **before the form renders**, so no UTR/NI/DOB is collected. Confirm you get the screen, not the 400. §9 finding 2 |
| Y2 | **Turnover ≥ £90,000** | The calculator diverts to the VAT screen first | 400 *"Your turnover is £90,000 or more, so you need the full self-employment pages (SA103F) rather than the short ones we prepare. Please speak to an accountant."* |
| Y3 | Turnover **89 999** | — | **ALLOWED.** Y2 and Y3 together pin the inclusive `>=` boundary |
| Y4 | **Scotland** | Calculator gates it at the region step | 400 *"We can only prepare a return for England, Wales and Northern Ireland right now."* ⛔ Scotland is **declined, not pending** |
| Y5 | `consent: false` on any upload door | The submit button is **disabled** | 400 *"Please tick the box to agree before uploading."* ⚠️ Only the CIS-statements door rejects it **before** buffering bytes; the three bank doors buffer the whole payload first |
| Y6 | Expenses **>** turnover | — | 400 *"Your expenses are higher than your income, which means a loss. We can't prepare that return automatically — please speak to an accountant."* |
| Y7 | **"Yes"** to any TR2 supplementary page except self-employment | — | 400 with the *"additional information that our standard CIS service doesn't currently cover"* message, **and a refusal row recorded** — check `/admin/tr2-refusals` |
| Y8 | Stale `declarationVersion` | — | 400 *"This declaration is out of date — please reload the page and try again."* |
| Y9 | `periodStart: "not-a-date"` on an upload | The form supplies a picker | ⚠️ **No server validation at all.** Fails as a generic *"Could not save your upload. Please try again."* — **after every file is already in the bucket** |
| Y10 | Partial bank details | — | 400 *"Please complete all your bank details … or leave them all blank."* |
| Y11 | **The n8n contract**, app side only | n8n is a *separate* system; see §12 | 201, and a lead + customer account + 90-day upload link + audit row. **Probed 9 Sep 2026: staging returns 401 with no token and 401 with a wrong one, so `LEAD_FORM_TOKEN` is configured** (an empty secret would give 503) |

Mint a token without the admin UI:

```sh
curl -X POST https://staging.quibo.co.uk/api/cis-documents/link -H "Authorization: Bearer $CIS_OPS_TOKEN" -H 'content-type: application/json' -d '{"lead_id":"PUT-THE-UUID-HERE"}'
```

Kept on one line on purpose: a pasted `\` continuation that splits leaves curl with no URL and
prints **nothing**, which reads as a dead endpoint rather than a typo. Expect **201** on success,
**401** if `CIS_OPS_TOKEN` is unset or wrong, **400** if `lead_id` is missing.

⚠️ **Never paste angle brackets into zsh** — `<file>` is read as input redirection.

The same token serves `/upload/[token]` **and** `/estimate/[token]`, deliberately: one token, so
revoking it closes every door. TTL is `UPLOAD_TOKEN_TTL_HOURS = 2160` — **90 days** (§9 finding 1a).

---

## 8. Outcome checklist

Tick each. **"Observed"** means the code has no opinion and you are recording behaviour, not
checking it against an expectation.

**Pre-flight** — [ ] 0.1 flags · [ ] 0.2 `PIPELINE_TOKEN` (401 not 404) · [ ] 0.3 key probe ·
[ ] 0.4 caps understood · [ ] 0.5 fresh alias

**Walk A** — [ ] A1 [ ] A2 (**2800, monthly + net**) [ ] A2b [ ] A2c (**expenses**) [ ] A3 [ ] A4
[ ] A5 [ ] A5b (**link still live**) [ ] A6 [ ] A6b [ ] A7 [ ] A8 [ ] A9 [ ] A10
[ ] A11 (**11 pages, not 13**) [ ] A12 [ ] A13 [ ] A14 [ ] A15

**Walk B** — [ ] B1 [ ] B2 [ ] B3 [ ] B4 [ ] B5 [ ] B6 [ ] B7 [ ] B8 (**order**) [ ] B9 [ ] B10
[ ] B11 [ ] B12 [ ] B13 [ ] B14 [ ] B15 [ ] B16 [ ] B17

**Walk C** — [ ] C1 [ ] C2 [ ] C3 [ ] C4 [ ] C5 [ ] C6 [ ] C7 (**expected to pass — that is the
finding**) [ ] C8 [ ] C9 *observed* [ ] C10 *observed* [ ] C11 *observed* [ ] C12 [ ] C13 [ ] C14
[ ] C15 [ ] C16 (**PII trap**) [ ] C17 [ ] C18

**Walk D** — [ ] D1 [ ] D2 [ ] D3 [ ] D4 [ ] D5 [ ] D6 [ ] D7 [ ] D8 [ ] D9 [ ] D10 [ ] D11
[ ] D12 [ ] D13 [ ] D14 [ ] D15 [ ] D16 (**vs D15**) [ ] D17 [ ] D18 [ ] D19 [ ] D20 [ ] D21
[ ] D22 [ ] D23 [ ] D24 [ ] D25 [ ] D26 [ ] D27 [ ] D28 [ ] D29 [ ] D30 [ ] D31 [ ] D32 [ ] D33

**Curl annex** — [ ] Y1 [ ] Y2 [ ] Y3 [ ] Y4 [ ] Y5 [ ] Y6 [ ] Y7 [ ] Y8 [ ] Y9 [ ] Y10 [ ] Y11

**Not testable today — do not raise these as bugs** — MFA (§9 finding 4) · `needs_review`
(finding 8) · the car-allowance second-check gap (finding 9)

---

## 9. Findings that need a decision, not a test

Each of these was found while writing this plan. They are **not** test cases: a test can only
confirm the code does what it does. Each needs someone to decide whether the behaviour is right.

**Provenance was searched** across `docs/**`, `.claude/rules/**`, `CLAUDE.md`,
`docs/corrections-log.md`, git log and dated code comments, on 9 Sep 2026.

| # | Finding | Decided by Rich or Aaron? |
| --- | --- | --- |
| 1 | £90k turn-away is a dead end, and the dashboard door has no gate | **No — undecided** |
| 2 | Four tax years in `TAX_YEAR_OPTIONS`, one works | **Premise changed** — Rich removed the selector |
| 3 | No tax-year coverage check on statements | **No — never raised** |
| 4 | Customer MFA absent from both wrangler envs | **Yes — shipped dark on purpose** |
| 5 | Password-protected PDFs unhandled | **No — never raised** (photos *are* decided in) |
| 6 | Nothing refuses a specimen case | **Yes — deliberate deferral**, on a premise this plan breaks |
| 7 | The "optional" expenses field silently removes the filing branch | **No — undecided** |
| 8 | `needs_review` unreachable | **Yes — documented** |
| 9 | Car allowance outside every second-check rule | **Yes — by construction** |
| 10 | The done screen shows **no case progress**, though `CaseProgress` exists | **No — undecided.** ✅ Closed 14 Sep 2026 by the journey rail, which retired `CaseProgress` |
| 11 | The pipeline stalled mid-batch on 9 Sep 2026 (14 of 24) | **Observed, cause unknown** |
| 12 | The upload screens never say a subbie can sign in and come back | **DECIDED 9 Sep 2026 — Gabriel: surface it.** Not built |
| 13 | The calculator prepares a real return from self-reported figures — no documents, no second check, no charge | **No — never raised** (found 10 Sep 2026) |
| 14 | A refresh removes the subbie's only route back to their own case, and keeps the progress panel showing | **No — never raised** (found 10 Sep 2026) |

### Finding 1 — £90k: a dead end, two contradictory messages, and one ungated door

**Nobody has decided this.** Every reference in the repo describes the gate's *mechanics*; none is
a commercial or tax ruling. The two constants are deliberately separate —
`SA103S_SHORT_FORM_TURNOVER_LIMIT` has a stated statutory basis (the printed form heading, and
box 9's five-cell comb physically holding at most £99,999), while `VAT_REGISTRATION_THRESHOLD`'s
own comment calls it a **"FORM-LAYER gate"** and names no author or date. Three problems:

**1a. The screen asks for something it gives no way to do.** `VatGateStep.tsx` says *"Let's talk /
This one needs a human / At £90,000 or more you're into VAT-registration territory… **Get in touch**
and we'll work it out with you properly"* — with **no link, no phone number, no email and no
form**. The only control is *"Edit my numbers"*, back to retyping. There is no chrome fallback
either: `/contact` exists but **is not linked from the navbar or footer**.

**1b. The web calculator throws the lead away; the Facebook path keeps it.** On the web the `vat`
branch fires `calc_vat_gate` and returns — it never reaches capture, so **no lead, no name, no
email**. The same component on the Facebook estimate page keeps the lead, because it already
exists, and that side has a written rationale (*"no lead goes unmessaged"*). So the
**higher-value segment is the one discarded**, and only the path that keeps it was reasoned about.

**1c. The dashboard is a second door with no £90k gate — this is the real defect.** The route's own
comment says *"The calculator already gates at this figure, so this is the server-side backstop for
a direct request."* **That premise is false for the dashboard.** `PreparedReturnFlow` is a
documented second entry point, its turnover comes from the customer's `turnover_declared` answer,
and `TurnoverDeclaredQuestion` validates only `> 0` — **no £90k check, no warning, no mention of
VAT.** So a subbie declaring £95,000 answers every question, authorises, and only then meets the
refusal, as a plain inline `FieldError` at the bottom of the longest form in the product. Compare
the wrong-*year* case, which is caught **before any PII is collected** (finding 2). The
inconsistency is undocumented.

**1d. The same customer is told two different things.** The estimator offers help (*"This one needs
a human… we'll work it out with you properly"*); the server refers them away (*"you need the full
self-employment pages (SA103F)… Please speak to an accountant"*). Neither screen ever says
"SA103F" or "accountant"; only the API does.

⚠️ **Raise 1a–1c with Rich.** Whether we serve, refer or turn away a >£90k subbie changes what we
build and whether a stated promise is kept — his call, not ours. **1d is ours to fix and tell him.**

### Finding 2 — the selector is gone; the *marketing* claim is what is left

Rich removed the tax-year selector (2026-09-02): *"just assume it's this year"*. It was
capture-only and never moved the estimate, so removing it cost the estimate nothing. Provenance is
now honest — `tax_year_source: "assumed"`, not `"stated"`.

The four-year window itself is **statute, not a product choice** (Aaron confirmed four years
claimable; `Sch. 1AB para 3 TMA 1970`), and the one-year limitation is on the go-live gap list.
The wrong-year refusal is **well built**: an early return *before* the form renders, so no PII is
collected.

⚠️ **What is left undecided is the copy.** `ResultStep` tells every subbie: *"Most CIS subbies
claim 3–4 years back… **we work out each year separately on your real figures**"* — a present-tense
service promise for three years the product cannot serve at all. The band is framed internally as
illustrative, but that **sentence** makes a service claim. No decision exists on it.

⚠️ **Four docs still describe the removed selector as live**, `CLAUDE.md:251` and
`.claude/rules/filing.md:28` among them. Do not trust them; they are being corrected separately.

### Finding 3 — nothing checks that the documents cover the tax year

**Never raised.** No decision, no TODO, no gap-list entry. `SA103S_TAX_YEAR_START/END` exist but
are read **only** by the filing layer for trading start/cease dates — no consumer touches
`parsed_statements`, `bank_statement_uploads` or `cis_documents`.

⚠️ **And the screen states the requirement it does not enforce.** Rich chose the wording
(2026-09-04) *"Send us your statements — 6 April 2025 – 5 April 2026"* rather than asking the
subbie to type dates. `period_start` / `period_end` are **optional and unvalidated**. So the page
names the exact period and then accepts any period, or none.

The failure mode is the class this repo elsewhere calls out by name: **eight of twelve months
upload, the batch reconciles green, and the return is computed on four months of missing
expenses** — rendering perfectly and reconciling against every other figure. Case C7 demonstrates
it. This is ours to raise, because it produces a wrong return silently.

### Finding 4 — MFA is dark on purpose, and the first step is not code

**Decided and documented.** `docs/customer-mfa-enablement.md`: *"built and shipped **dark**. This
is the order to light it in, and the one step that is not code."* Both flags are unset ⇒ false, so
absence **is** the shipped state — step 1 simply has not been done.

⛔ **Step 0 first, and it is a Supabase console setting, not a deploy.** Supabase gates the
Enrollment, Challenge and Verify APIs at **project level**; at `Verification Disabled` enrolment
fails at runtime *while the code looks perfectly correct*. It must be enabled on **quibo-test and
quibo-live separately** and proven **behaviourally in each** — *"a staging pass transfers nothing
to production — that is the distinction that has already cost this repo one wrong go/no-go call"*.

⚠️ **`CUSTOMER_MFA_ENABLED` is not itself the attestation blocker; `CUSTOMER_MFA_REQUIRED` is** —
and **do not tick attestation 4 while it is false.** But ENABLED blocks it *transitively*: one
named prerequisite for considering REQUIRED is knowing the adoption rate (`mfa_enrolled` vs
`mfa_challenge_failed`), which cannot be learned until MFA is on. The other prerequisite — asking
Plaid what attestation 4 actually requires — **had not been asked as of 26 Aug 2026**. Keep
attestation **4** (customer login, open) distinct from **8** (internal console MFA, closed
26 Aug 2026); they read almost identically and sit four rows apart.

⚠️ **The challenge path is not dead code.** A customer who already enrolled is **still
challenged**, regardless of either flag — switching the feature off must not silently downgrade
someone relying on their factor. Their route out is the admin recovery route. **Intended.**

### Finding 5 — password-protected PDFs: nothing, anywhere

**Photos are decided in and fully handled** (see C11) — that half is not a gap.

**Password protection is:** no decision, no doc, no TODO, no named error code, and **no
customer-facing copy anywhere telling people not to do it.** There is no upload guidance at all.

It matters because **banks commonly email statements as password-protected PDFs**, keyed on DOB or
postcode. That makes it a likely *first-contact* failure — and it lands in the generic `failed`
bucket, indistinguishable from a network blip, in a codebase that otherwise insists on named
discriminants (`declared_unreadable`, `missing_balances`, `batch_period_unreadable`) for exactly
this reason. **Ours to raise:** a named code plus one line of upload copy is cheap.

### Finding 6 — nothing refuses a specimen case, and the reason no longer holds

`buildExpenseForm` sets `isSpecimen`; **nothing reads it.** The deferral was deliberate and
reasoned — *"there is no route by which a real case is marked specimen, so a guard in
`/api/dashboard/authorise` would today be unreachable code"*.

⚠️ **This plan breaks that premise.** *"A tester deliberately uploading the specimen corpus"* is
exactly the route the reasoning did not anticipate. `test/fixtures/rich-specimen/README.md` also
still asserts the guard exists, and the type comments say *"Blocks authorisation"* — so a tester
reading either would believe they were protected. **Never run the specimen corpus through
authorise on production.**

### Finding 7 — the field the UI calls optional deletes the filing branch

`InputStep.tsx` labels expenses *"optional — we'll use a trade average"*. Leaving it blank sets
`expensesWereDefaulted = true`, and **both** `declaration` and `prepare_return` are guarded on
`!estimate.expensesWereDefaulted`. So taking the label at its word **silently removes the entire
paper-post filing journey** — no error, no explanation, the steps simply do not exist.

⚠️ **And the field is now doubly out of reach.** Since the one-question redesign the five optional
figures render only behind `showAdvanced`, which **nothing sets except ResultStep's "Edit my
numbers"**. So the default path for every subbie arriving from an ad is: answer one question, see a
range, and never encounter the field whose absence closes the filing branch. The blank is no longer
a choice a subbie declines to make — it is the **only** outcome unless they go looking.

Each part is individually defensible: one question converts better, a trade average is a sound
default, and a defaulted expense figure has no business on a signed return. **The combination is
what nobody decided** — and the same redesign cut the strapline that used to tell people on that
screen that everything else is a trade average, so the honesty now rests entirely on the range
copy. Most likely way a real customer loses the filing flow without ever knowing it existed.

⛔ **Do not fix this one on its own — read finding 13 first.** The obvious remedy (tell people to
press "Edit my numbers" so the branch lights up) sends them to a return built from self-reported
figures, with no second check and no charge. The guard described here is currently the main thing
keeping that path hard to reach.

### Finding 10 — the done screen tells a subbie nothing about their documents

⛔ **First, kill the tempting wrong version of this.** The pipeline does **not** depend on the
customer's browser. `kickOffStatementPipeline` is **awaited inside the upload route** — *"Awaited
so the Worker isn't torn down mid-request… a bare fire-and-forget fetch can be discarded before it
is even dispatched"* — and every later hop is a server-to-server POST carrying a `hop` counter.
Closing the tab changes nothing. **Do not build a "keep this tab open" warning or a parse
animation.**

The real gap: `CaseProgress` — three stages, *"We're waiting for your documents"* → *"We've got
your documents"* → *"We're going through your statements"* — is mounted on **`/upload/[token]` and
`/dashboard/questions` only**. It is **not** on the calculator's done screen, which is exactly
where a subbie who has just uploaded 24 files lands. The person most likely to want reassurance is
the one shown none.

⚠️ **The three-stage coarseness is deliberate and should stay.** *"Every one has to be backed by an
artefact we can point at, and a stage we cannot evidence is a stage we would end up guessing"*, and
it is monotone by construction so a refresh can never appear to go backwards. No timeframe is
promised anywhere, because `CASE_RESPONSE_TIME` is null until Aaron sets one. A per-file progress
bar would promise precision we cannot evidence and a speed nobody has agreed.

**So the fix is to mount the component that already exists, not to design a new one.** Raised by
Gabriel while testing, 9 Sep 2026.

✅ **CLOSED 14 Sep 2026, and not the way this paragraph proposed.** `CaseProgress` was **retired**
rather than mounted: the six-station **journey rail** ([components/journey/JourneyRail.tsx](../components/journey/JourneyRail.tsx),
model in [lib/journey/stations.ts](../lib/journey/stations.ts)) replaced it and renders on the
calculator from the **first** screen, on `/upload/[token]`, on `/estimate/[token]`, on
`/upload/[token]/questions` and on `/dashboard/questions`. Everything the paragraph above defends
still holds: every station is backed by an artefact, it is monotone by construction, and no
timeframe is promised while `CASE_RESPONSE_TIME` is null. The three stages became six stations
(Estimate, CIS documents, Bank documents, AI review, Questions, Form) because the question a subbie
was asking — *"how much further?"* — needs the whole line, not our own workflow. A skipped upload
step draws as a **dashed** bar (`passed_without_sending`), never as done. **The copy this plan used
to quote — *"We've got your documents"*, and the markers Waiting / Received / Checking — no longer
exists anywhere in the repo.**

### Finding 11 — the pipeline stalled mid-batch, and nothing surfaced it to the tester

Observed on the first real staging run, 9 Sep 2026, batch `d9649dea` (lead `a8d43a3a`):
**14 of 24 files parsed, every one `reconciled`, then nothing.** 14 steps all `succeeded`, zero
`claimed` in flight, no new step after 2 minutes. It stopped at index 14 — the files array is bank
0–11 then card 12–23, so it worked in index order and quit after the second card file.

**Ruled out:** the hop ceiling (27), the per-lead daily batch cap (3, this was 1), the daily step
cap (300, this was 14), and parse failure (all 14 succeeded and reconciled).

**Remaining causes** (⚠️ these used to alert ops as well as log; the SMS alerts were removed in Sep 2026, so `wrangler tail` is now the ONLY way to tell them apart):
`kickoff_failed` (dispatched and refused), `kickoff_threw` (never reached the route), or
`hop_not_scheduled` (accepted but `waitUntil` dropped). Distinguishing them needs the Worker log,
and Cloudflare's are ephemeral without Logpush — **so run `npx wrangler tail --env preview` before
the next upload if you want to catch it live.**

⚠️ **Two things this exposes beyond the stall itself.** The pipeline never retried, by design, so
a dropped hop ended the run permanently — correct as a rule about *parses*, but it meant a stall
was invisible until someone looked. And **the tester had no way to tell**: every screen said the
upload succeeded, which is the precise scenario those ops alerts existed for. ⛔ **Those alerts
no longer exist** (removed Sep 2026 — see the document-intake rule), so `OPS_ALERT_NUMBER` is
inert and `console.error` is the only trace in every case.

✅ **THIS FINDING IS ADDRESSED** — `resumeBatch` plus the scheduled sweep, now driven by a
**Cloudflare cron trigger** declared per environment in `wrangler.jsonc`
(`"triggers": { "crons": ["* * * * *"] }`, handled by `scheduled()` in `worker/index.ts`), re-dispatch
a dropped hop from the batch's current hop, within ~1 minute for a batch nobody is watching. **A
failed parse is still never re-run**: the rule was right about parses and over-broad about
transport. Two things to re-test rather than assume: that the cron is actually registered on the
environment under test (a `wrangler` dry run cannot prove this — `npx wrangler tail --env preview`
must show a `[pipeline-cron] swept` line within ~60 seconds of a real deploy), and that a `200`
reporting `resumed: 0` with everything `idle` is read correctly — that means the target has
`AUTO_PIPELINE_ENABLED` set but **no `PIPELINE_TOKEN`**. ⚠️ **Both environments are fully
configured as of #516**, so seeing that now means a secret has rotated away, not that it was never set.

**Recovery costs nothing:** `parsed_statements` is append-only, so the 14 good rows stand. Parse
the remaining 10 by hand from `/admin/leads/[id]` (§5.4), then chain and categorise.

### Finding 12 — the upload screens never tell a subbie they can sign in and come back

**DECIDED: surface it. Gabriel, 9 Sep 2026, while testing.** *"You can sign in with your email and
come back"* on the upload screens. Recorded here as decided-but-not-built, with the three things
whoever builds it needs to know first.

**The gap is real.** Neither the calculator's `"cis"` step nor its bank-statement step says
anything about an account, and the one screen that *does* offer sign-in — the done screen —
**silently loses the button on reload**: it is gated on `signInCtaDrawn`, which requires a *live
upload token*, and that token is in memory only. So the prompt is designed to appear exactly where
a refresh removes it. `/login` works throughout (capture created the account, and
`shouldCreateUser: false` means it works *because* it exists), but nothing points anyone at it.

**Three constraints, none of them a veto:**

1. ⚠️ **`docs/signup-gate-position.md` freezes the gate position** — *"No change to gate position
   ships before the campaign runs."* More prompts, earlier and more often, is a position change in
   effect. Whether this ships before or after the campaign is Rich's call, not an implementation
   detail.
2. ⚠️ **A version of this was removed on 28 Aug 2026.** A footnote on the token page offering to
   *"follow your claim without this link"* was pulled for friction (typing an address we already
   hold) and for competing with `NextStepsPanel`'s one-tap button on the same page. **That
   rationale is token-page-specific** — the calculator's upload screens have no such button — so it
   does not transfer, but do not re-add it *there* without re-opening that decision.
3. ⚠️ **It touches the only surviving intent metric.** `account_prompt_shown` fires **at most once
   per calculator session** and is the denominator of
   `account_prompt_shown → account_prompt_clicked`. The old capture→account rule is **VOID since
   7 Sep** because capture now provisions the account unconditionally. Adding prompts to more
   screens changes what that denominator means, and the doc is explicit that comparing across such
   a change *"measures the code change, not behaviour."* **Decide whether the new copy counts as a
   prompt for that event before writing it** — silently inflating `shown` would break the metric
   without breaking any test.

⚠️ **Read finding 14 alongside this one.** Copy telling a subbie they can sign in and come back is
worth little while the button that does it disappears on refresh. Fixing this one alone produces a
screen that *promises* a way back next to a control that is no longer there.

**Cheapest honest version:** copy only, no new CTA, not wired to `account_prompt_*` — so it informs
without changing the measured funnel. The two adjacent fixes (show the journey rail on the done
screen per finding 10 — **done 14 Sep 2026**, though by replacing `CaseProgress` with the rail
rather than by mounting it — and stop the sign-in button vanishing on reload) close most of the
same gap and touch no decision at all.

### Finding 13 — the calculator prepares a real return from self-reported figures, free and unexamined

**This is finding 7 seen from the other side.** Finding 7 is about what happens when the
`expensesWereDefaulted` guard *fires*. This is about what it opens when it does **not**.

`POST /api/prepared-return` has **two figure sources and one output**, and its own header says why:

> The calculator posts `figures` — the subbie's own estimate. The dashboard posts
> `authorisedCase: { leadId }` and no figures, and the money is then loaded SERVER-SIDE from the
> `return_authorisations` snapshot they already authorised, **so an evidence-backed box 20 reaches
> the form instead of a self-reported one.**

On the dashboard path boxes 9, 20, 25, 24.1 and 38 all come from the authorised snapshot — the
product as sold: upload, parse, categorise, confirm, authorise, pay. On the **calculator** path the
entire guard is `paperPostEnabled && estimate && !estimate.expensesWereDefaulted`, and that path:

- requires **no documents at all** — nothing in the guard mentions an upload, a batch or a parse;
- runs **no second check** — that lives on the authorise path (`409 second_check_flags`), so the
  30%-of-turnover and £5,000-single-claim rules never see these figures;
- takes **no payment** — there is no `billing`, `mandate`, `payment`, `charge`, `stripe` or
  `cohort` reference anywhere in `app/api/prepared-return/route.ts`, and `isBillingEligible` is
  called only from `app/dashboard/questions/page.tsx` and `lib/billing/mandate.ts`.

So the deliverable priced at **£49 / £99** (`bandedFeePence`) is obtainable free, from figures the
subbie typed, with nothing examining them — and it is **live in production**, since
`PAPER_POST_FLOW_ENABLED` is `true` in both environments.

**Nobody chose this either; it is a chronology.** Paper-post shipped **21–23 Jul 2026** (#100,
#111), when the calculator path was the *only* route to a return and had no choice but to ask for
expenses. The pipeline only began running unattended on **9–10 Sep 2026**. The calculator branch
was never revisited against the product that grew up beside it.

⚠️ **Findings 7 and 13 pull in OPPOSITE directions — do not fix 7 in isolation.** The obvious
remedy for 7 is to nudge people toward "Edit my numbers" so the filing branch lights up on the
default path. That **widens this one**: more subbies reaching a free, unevidenced return instead of
the document journey. Today the finding-7 guard is the main thing keeping this path hard to find —
an accident that happens to be protecting the paid product, not a control anyone designed.

**The decision needed is a product one, not an engineering one:** is a document-free,
self-reported return something Quibo offers at all? If yes it needs a price and a second check; if
no, the calculator's prepare-return CTA should route into the document journey rather than around
it. Either answer makes finding 7 straightforward. Neither can be settled in the code.

### Finding 14 — a refresh deletes the way back, and leaves the progress panel showing

**Sibling of finding 12, but a different mechanism.** Finding 12 is that we never *tell* a subbie
they can sign in and come back. This is that the one control which would let them **disappears on
reload**, silently, while the screen still looks healthy.

`Calculator.tsx` states the asymmetry itself:

> `leadId` SURVIVES A RELOAD WHERE `uploadToken` DOES NOT: resume.ts persists the id and
> deliberately excludes the token as a credential. That asymmetry is the whole reason this panel is
> keyed on the id while the sign-in button below is keyed on the token — **a refresh loses the
> button and keeps the progress.**

So after a refresh on the done screen the subbie sees their case progress — because
`DoneCaseProgress` is keyed on `leadId`, which `resume.ts` persists — and **no** "Email me a
sign-in link" button, because `onSendSignInLink` is withheld without `uploadToken`, which is
in-memory only. The screen reads as working. The only route back is gone.

⚠️ **Unchanged by the 14 Sep 2026 journey rail, despite the component name.** `DoneCaseProgress`
was retired, but the rail that replaced it is keyed on the same persisted `leadId`, so the
asymmetry this finding describes still holds exactly as written: **a refresh loses the button and
keeps the progress.**

**Close the tab and it is worse:** `sessionStorage` (`qb_calc_v2`) is per-tab and dies with it, so
returning through browser history gives `?step=done` and nothing else — no figures, no `leadId`.

⚠️ **The data is NOT lost, and that is the point.** `provisionCapturedLead` has already written the
lead, created the customer account and minted the upload token with a **90-day** TTL
(`UPLOAD_TOKEN_TTL_HOURS = 2160`). The case is sitting there, linked and waiting. What is missing is
purely the subbie's route to it — and no mail is sent at capture (deliberate: a session granted on a
typed address would open an existing subbie's claim, and auth email is capped at 30/hour project-wide
shared with `/login`), and the upload URL is never shown on web capture.

⛔ **THE OBVIOUS FIX IS THE WRONG ONE — do not put the token in the URL.** It is tempting, and the
opaque-token pattern already exists (`/estimate/[token]`, `/upload/[token]`, the same token). But
`fbq` sends the **full document URL** in its PageView payload — the very reason `resume.ts` keeps
figures out of the query string — so Meta would receive a live credential that opens
`/upload/[token]`, and any shared or pasted link would become an account-opening link. That trades a
recoverability problem for a security one. The WhatsApp path can carry the token precisely because
it delivers to a **verified number**, not to a browser address bar.

**The narrow fix** is to key the done-screen CTA on `leadId` — which already survives a reload —
rather than on `uploadToken`, and let the server resolve the token. **The question that has to be
answered first is a credential one:** is a `leadId` sufficient proof to cause an email to be sent to
the address already on that lead? It grants no read access, and the mail goes to the lead's own
inbox, so the worst case is rate-limitable nuisance mail rather than disclosure — but that is a
judgement to record, not to slip into a commit.

### Finding 8 — `needs_review` is unreachable

Documented in `status.ts`. Both production call sites pass `reviewReasons: []`. **Not a bug, not
testable.** The fall-through to `needs_answer` is deliberate: *"a card that vanishes is
indistinguishable from an approved one."*

### Finding 9 — the largest deduction the product can produce is unexamined

**By construction, and known.** Second-check rules read box 9, box 20 and confirmed claims; a car's
allowance lands in box 24.1/25 and reduces box 28. A 100% first-year allowance on a new EV can
exceed all of box 20 and is flagged by nothing. On the production gap list already. **Not
testable** — confirm it is *not* flagged, and do not raise it as a bug.

---

## 10. What a green run still does not tell you

- **That the estimate is right.** The engine is a conservative range and stays a single pass.
  Nothing downstream feeds back into it.
- **That a real bank's PDF parses.** The specimen corpus is the only document set with published
  expected values, and it was built to be parseable. A real Barclays or Monzo export is a
  different document.
- **That the key works in production.** `ANTHROPIC_API_KEY` is proven non-empty in both
  environments, which proves **length, not validity**. quibo-live has run **zero** parses, so the
  first real parse there is still the first proof.
- **That the numbers are right for any year but 2025/26.** Only 2025/26 is signed off, while a
  subbie can claim four years back.
- **That Scotland works.** It refuses by design. Confirm it *refuses*.
- **That the second check catches a large car allowance.** By construction it cannot (finding 9).
- **That a specimen case is safe to authorise.** Nothing currently blocks one (finding 6).
- **That the n8n workflow works.** Out of scope here, deliberately — see §12.

---

## 11. How a subbie gets back into a half-finished journey

Asked while testing, and worth knowing before you close a tab mid-walk.

**The calculator's own state is `sessionStorage` under `qb_calc_v2`, and it dies with the tab** —
deliberately, mirroring the `qb_sid` session cookie. The **upload token is excluded** from that
allow-list because it is a credential, so even a same-tab restore loses it and the done screen then
draws no sign-in button.

| Situation | Route back | What they get |
| --- | --- | --- |
| **Same tab** | Automatic, from `sessionStorage` | Their step, figures, `leadId`, captured flag — **not** the upload token |
| **Tab closed, web capture** | **Sign-in link → `/dashboard`** (done-screen button, or `/login`) | Case list, bank-statement upload (**no card zone**), `/dashboard/questions` (**journey rail** at the top), `/dashboard/return` |
| **Tab closed, WhatsApp / lead-form** | **`/upload/[token]`**, live 90 days | **Journey rail** + the CIS identity form + repeatable bank upload |
| **Just wants the figure again** | `/estimate/[token]` | The same token, resolved server-side, with the **journey rail** above the figure |

⚠️ **What a tester should see on the rail, whichever route they came back by.** Six stations left to
right — **Estimate · CIS documents · Bank documents · AI review · Questions · Form** — and the four
states are distinguishable without colour: **done** is a solid bar, **current** is solid with a ring
and a bolder label plus the only caption on screen, **upcoming** is muted, and a step they **skipped**
is a **dashed** bar, never solid. The Form station is absent entirely, not greyed, where
`PAPER_POST_FLOW_ENABLED` is off. **No figures anywhere on it.** The caption must match what we
actually hold, not merely where they have got to: with nothing uploaded, AI review reads *"We'll start
checking as soon as your statements are with us"*, and with questions part-answered, Form reads *"We'll
have your return ready to print once everything's answered"*. ❌ *"in the queue to be checked"* or
*"your return is ready to check, print, sign and post"* in either of those states is the defect.
❌ **No rail at all** on a returning subbie means the artefact counts could not be read — deliberate,
since drawing zeros would tell someone who uploaded last week that we are still waiting.

**The design intent is re-entry by artefact state, not by replaying calculator steps.** The
journey rail says where the case stands and the dashboard offers the next real action. That is
also why `prepare_return` being unreachable by URL strands nobody: `/dashboard/return` is a
documented **second entry point** to the same prepared return, because *"a subbie who uploaded
documents did not necessarily come through the calculator at all"*.

⚠️ **The gap, and it is specific to the web-capture journey.** A web-captured subbie has a 90-day
upload link **minted for them and never shown to them** — that link is WhatsApp-delivered on the
lead-form path only. So after closing the tab their only self-service route back is the sign-in
link, and the done-screen button that offers it **disappears on reload**. `/login` still works
(capture created the account, and `shouldCreateUser: false` means it works *because* the account
exists), but nothing on any screen tells them that is the way back.

⚠️ **`/dashboard` is bank-only.** Its door reads no `cardFiles` field, so a subbie returning that
way cannot send credit-card statements — the calculator's session door and the tokenised
`/upload/[token]` page accept those. Decided for this launch, not an oversight, but it means
coming back *this* way silently excludes one document family, where coming back via the
tokenised link does not.

## 12. n8n is a separate pass, and this plan deliberately excludes it

**n8n does not touch documents.** The `[Facebook] — Create Lead` workflow
(`move-37.app.n8n.cloud`, id `VCvh0OvwyEa52rmo`, exported to
[docs/n8n/facebook-leads-workflow.json](n8n/facebook-leads-workflow.json)) watches the
`facebook_leads` tab of the Quibo_Leads spreadsheet and POSTs each new row to
`POST /api/leads/from-lead-form`, which creates the customer account, the lead, the **90-day
upload link** and the audit row, then sends the WhatsApp intake template. **It stops there.**

It is an *inbound lead-capture* path — a third entry point beside web capture and an
admin-minted link. **Every document door past that point is identical** whichever way the lead
arrived: same token, same endpoints, same validators, same parse. So testing documents through an
n8n-created lead adds **no coverage** of anything in §4–§6.

**What this plan does cover:** case **Y11**, the app's half of the contract — a synthetic row
posted straight to `/api/leads/from-lead-form` with curl. No n8n change, no WhatsApp send, no
cloud credentials. That proves the endpoint n8n depends on.

**What a real n8n pass would need, and why it is not a test step:**

| Prerequisite | Why it is not casual |
| --- | --- |
| Activate the workflow and attach credentials | It is **INACTIVE with no credentials attached**, and it landed in the **personal** n8n project, not **GABRIEL** where the Sheets/Twilio/WhatsApp credentials live. Move it first or the nodes cannot see them |
| Accept that success **sends a real WhatsApp message** | Staging has its own from-number (`whatsapp:+447414145403`; production is `+447728327316`). Template wording is approved once per WhatsApp Business account, approved bodies are **uneditable**, and a rejection **burns the template name for 30 days** |
| Mint the `lead_import_batches` row **up front** | `npm run import:lead-cohort -- --create-batch …`, with a **verbatim** snapshot of the live Facebook form wording — not a paraphrase, and not a draft version |
| Make the `--whatsapp-named-in-consent` declaration | **A human legal judgement, not a box to tick.** It refuses `yes`, `1` and a bare flag, because a value someone had to interpret is not a declaration. Two generations of pattern-matching were tried and each shipped a defect in the unrecoverable direction |

⚠️ **After any node rename, grep the export before trusting it.** `$('Node Name')` expressions
are **not** rewritten — not even by the n8n MCP server's `renameNode`, which already left all
three Sheets nodes matching a trigger name that no longer existed. Nothing warns you; the
workflow simply stops matching rows at runtime.

Compliance gates: [docs/n8n-lead-form-runbook.md](n8n-lead-form-runbook.md). Wiring:
[docs/n8n/README.md](n8n/README.md).
