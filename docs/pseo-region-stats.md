# pSEO region statistics — sourced figures

Provenance for every regional figure rendered in `regions.local_stat_1`. The
migration that seeds those rows pastes from this file; nothing here is estimated,
rounded from memory, or inferred from a neighbouring region.

**Retrieved:** 2026-08-25, by fetching each region's Nomis labour market profile
individually and confirming the report named the expected region before reading
its Construction row.

---

## The measure, and why it changed

The one pre-existing region row (`north-east`, live in production) used **ONS
Business Register and Employment Survey (BRES) employee jobs** — 44,000, 5.3%.
Every row in this file uses **ONS workforce jobs by industry section (SIC 2007),
seasonally adjusted (March 2026)** instead. That is a deliberate switch, applied
to all eleven regions including a rewrite of `north-east`, for three reasons:

1. **BRES employee jobs excludes the self-employed.** Our entire audience is
   self-employed CIS subcontractors, so the employee-jobs measure omits the very
   people reading the page. Workforce jobs counts employees and self-employed
   together, which is what "how much construction work is there round here"
   actually means to a subbie.
2. **Consistency beats familiarity.** Leaving the North East on employee jobs
   while ten new regions used workforce jobs would publish two different measures
   side by side across one national page set. A reader comparing Newcastle
   (44,000 / 5.3%) with Manchester (237,000 / 5.9%) would be comparing unlike
   things, and nothing on the page would tell them so.
3. **BRES Table 4 (region × industry) is not machine-readable.** It ships as
   `.xlsx` only and its dataset URL 404s; the Nomis profiles render the figure as
   HTML. Reproducing BRES per region would have meant parsing spreadsheets by
   hand — the highest-risk way to get a customer-facing number wrong.

The North East's old figure was not wrong. Both numbers are correct for their own
measure; this is a change of measure, not a correction. **Do not "restore" the
44,000 figure** without also reverting the other ten, or the inconsistency in
point 2 comes straight back.

Caveat to carry: workforce jobs is a quarterly, seasonally-adjusted, revisable
series, where BRES is annual. The copy says "around", so a revision of a few
thousand does not falsify the sentence — but the retrieval date above is what
dates these figures, and they should be re-read if the rows are ever rewritten.

---

## Source, common to every region

- **Series:** ONS workforce jobs by industry section (SIC 2007), seasonally
  adjusted. Section F = Construction.
- **Period:** March 2026 (the period label printed on each report).
- **Access:** Nomis labour market profile per region,
  `https://www.nomisweb.co.uk/reports/lmp/gor/<code>/report.aspx`.

`local_stat_2` is the same UK-wide sentence for every region and needs no
research — it is reused verbatim from the existing production row:

> If you've overpaid, there's a four-year time limit to claim it back — you can
> normally go back up to the last four tax years.

cited as: four-year overpayment-relief time limit (para 3, Schedule 1AB TMA
1970), per HMRC Self Assessment Claims Manual SACM12155
(https://www.gov.uk/hmrc-internal-manuals/self-assessment-claims-manual/sacm12155).

---

## north-east

**local_stat_1 (rendered):**
Construction accounts for around 86,000 jobs in the North East — about 7.0% of all jobs in the region.

**source_note fragment:**
local_stat_1: ONS workforce jobs by industry section (SIC 2007), seasonally adjusted, March 2026 — Section F Construction 86,000 jobs = 7.0% of total workforce jobs in the North East; via Nomis labour market profile (https://www.nomisweb.co.uk/reports/lmp/gor/2013265921/report.aspx). Retrieved 2026-08-25.

## north-west

**local_stat_1 (rendered):**
Construction accounts for around 237,000 jobs in the North West — about 5.9% of all jobs in the region.

**source_note fragment:**
local_stat_1: ONS workforce jobs by industry section (SIC 2007), seasonally adjusted, March 2026 — Section F Construction 237,000 jobs = 5.9% of total workforce jobs in the North West; via Nomis labour market profile (https://www.nomisweb.co.uk/reports/lmp/gor/2013265922/report.aspx). Retrieved 2026-08-25.

## yorkshire-humber

**local_stat_1 (rendered):**
Construction accounts for around 192,000 jobs in Yorkshire and the Humber — about 6.7% of all jobs in the region.

**source_note fragment:**
local_stat_1: ONS workforce jobs by industry section (SIC 2007), seasonally adjusted, March 2026 — Section F Construction 192,000 jobs = 6.7% of total workforce jobs in Yorkshire and The Humber; via Nomis labour market profile (https://www.nomisweb.co.uk/reports/lmp/gor/2013265923/report.aspx). Retrieved 2026-08-25.

## east-midlands

**local_stat_1 (rendered):**
Construction accounts for around 175,000 jobs in the East Midlands — about 7.0% of all jobs in the region.

**source_note fragment:**
local_stat_1: ONS workforce jobs by industry section (SIC 2007), seasonally adjusted, March 2026 — Section F Construction 175,000 jobs = 7.0% of total workforce jobs in the East Midlands; via Nomis labour market profile (https://www.nomisweb.co.uk/reports/lmp/gor/2013265924/report.aspx). Retrieved 2026-08-25.

## west-midlands

**local_stat_1 (rendered):**
Construction accounts for around 159,000 jobs in the West Midlands — about 5.3% of all jobs in the region.

**source_note fragment:**
local_stat_1: ONS workforce jobs by industry section (SIC 2007), seasonally adjusted, March 2026 — Section F Construction 159,000 jobs = 5.3% of total workforce jobs in the West Midlands; via Nomis labour market profile (https://www.nomisweb.co.uk/reports/lmp/gor/2013265925/report.aspx). Retrieved 2026-08-25.

## east-of-england

**local_stat_1 (rendered):**
Construction accounts for around 284,000 jobs in the East of England — about 8.5% of all jobs in the region.

**source_note fragment:**
local_stat_1: ONS workforce jobs by industry section (SIC 2007), seasonally adjusted, March 2026 — Section F Construction 284,000 jobs = 8.5% of total workforce jobs in the area Nomis labels "East"; via Nomis labour market profile (https://www.nomisweb.co.uk/reports/lmp/gor/2013265926/report.aspx). Retrieved 2026-08-25.

## london

**local_stat_1 (rendered):**
Construction accounts for around 294,000 jobs in London — about 4.5% of all jobs in the capital.

**source_note fragment:**
local_stat_1: ONS workforce jobs by industry section (SIC 2007), seasonally adjusted, March 2026 — Section F Construction 294,000 jobs = 4.5% of total workforce jobs in London; via Nomis labour market profile (https://www.nomisweb.co.uk/reports/lmp/gor/2013265927/report.aspx). Retrieved 2026-08-25.

## south-east

**local_stat_1 (rendered):**
Construction accounts for around 369,000 jobs in the South East — about 7.3% of all jobs in the region.

**source_note fragment:**
local_stat_1: ONS workforce jobs by industry section (SIC 2007), seasonally adjusted, March 2026 — Section F Construction 369,000 jobs = 7.3% of total workforce jobs in the South East; via Nomis labour market profile (https://www.nomisweb.co.uk/reports/lmp/gor/2013265928/report.aspx). Retrieved 2026-08-25.

⚠️ This clause said "any UK region" until independent verification flagged it. The check behind it never covered Scotland, and that exclusion sat only in this internal note — where no reader could see it — while the rendered sentence asserted a UK-wide superlative. Narrowed to "English" first; then, in final review (2026-08-25), deleted from the rendered sentence entirely rather than left resting on an invisible `source_note` caveat (see "Checks run against this file" below). **If a comparative clause is ever restored here, do not widen it back to "UK" without fetching Scotland's profile**, which this project otherwise has no reason to hold.

## south-west

**local_stat_1 (rendered):**
Construction accounts for around 197,000 jobs in the South West — about 6.3% of all jobs in the region.

**source_note fragment:**
local_stat_1: ONS workforce jobs by industry section (SIC 2007), seasonally adjusted, March 2026 — Section F Construction 197,000 jobs = 6.3% of total workforce jobs in the South West; via Nomis labour market profile (https://www.nomisweb.co.uk/reports/lmp/gor/2013265929/report.aspx). Retrieved 2026-08-25.

## wales

**local_stat_1 (rendered):**
Construction accounts for around 85,000 jobs in Wales — about 5.8% of all jobs in the country.

**source_note fragment:**
local_stat_1: ONS workforce jobs by industry section (SIC 2007), seasonally adjusted, March 2026 — Section F Construction 85,000 jobs = 5.8% of total workforce jobs in Wales; via Nomis labour market profile (https://www.nomisweb.co.uk/reports/lmp/gor/2013265930/report.aspx). Retrieved 2026-08-25.

## northern-ireland

**local_stat_1 (rendered):**
Construction accounts for around 63,000 jobs in Northern Ireland — about 6.5% of all jobs there.

**source_note fragment:**
local_stat_1: ONS workforce jobs by industry section (SIC 2007), seasonally adjusted, March 2026 — Section F Construction 63,000 jobs = 6.5% of total workforce jobs in Northern Ireland; via Nomis labour market profile (https://www.nomisweb.co.uk/reports/lmp/gor/2013265932/report.aspx). Retrieved 2026-08-25.

---

## Checks run against this file

- **No refund figures.** No row mentions a refund amount, an average refund, a
  percentage who overpay, or a per-trade expense percentage. Every figure is a
  jobs count or a share of jobs.
- **No Scotland.** No Scottish row exists, and no rendered sentence names
  Scotland. `isSupportedTaxRegion` is closed, so we do not serve that market.
- **Every figure carries a URL** in its `source_note` fragment, plus the series,
  period and retrieval date.
- **`local_block` values were reviewed too** (final review, 2026-08-25) — not just
  the stat fields above. Checked for: uncited devolved-tax-law claims (Wales and
  Northern Ireland both had one, asserting their income tax rates and bands match
  England's, which is a Senedd/Stormont matter this product has no sign-off on and
  a 2025/26 coincidence rather than a rule — both rewritten to drop the tax claim);
  uncited superlatives (London's "densest concentration of construction work in
  the UK" had no `source_note` entry and sat next to a stat showing London's
  jobs share as the *lowest* of the eleven — dropped); and the contractor-deducts
  framing required by `20260820130000_rewrite_trade_hero_copy.sql` (two blocks —
  East of England, London — had regressed to "subbies lose" / "CIS takes"
  phrasing and were rewritten to the contractor-deducts form).
- **Two rendered sentences originally carried a comparative clause**
  (`east-of-england`, `south-east`) that was our own arithmetic across the rows
  above rather than an ONS statement. Both were flagged only in their own
  `source_note` — internal, never rendered — so the disclosure was invisible to
  the reader and silently depended on re-checking the ranking after any ONS
  revision. Final review (2026-08-25) deleted both clauses rather than leave
  them resting on that invisible caveat; the jobs counts and percentages under
  them are untouched. Before deletion they were scoped to **English** regions,
  the widest scope these eleven rows actually support — the South East clause
  originally claimed "any UK region" while its check excluded Scotland, and
  independent verification caught that the exclusion was invisible to the
  reader.
- **Every figure independently re-verified** on 2026-08-25 by a second pass that
  re-fetched all eleven URLs and checked each jobs count, percentage, period
  label and reported region name against the source. All eleven confirmed, no
  mismatches. Two regions were cross-checked by pulling their full twenty-row
  industry breakdown, to confirm the fetches were live reads rather than the
  figures being echoed back.
- **Plausibility.** The eleven figures sum to roughly 2.14 million construction
  jobs across the UK excluding Scotland, which is the right order of magnitude
  for a UK construction workforce of about 2.3 million including Scotland and the
  self-employed. The shares span 4.5% (London, finance-heavy) to 8.5% (East of
  England), which is a credible spread rather than a suspiciously flat one.
