# Official HMRC form templates (paper-post flow)

These are the **unmodified official HMRC PDFs** the paper-post flow fills in and returns
for the subbie to print, sign and post. They are served as static assets (via the
Cloudflare `ASSETS` binding) and read at request time by the PDF generator
([lib/filing/sa103s-pdf.ts](../../lib/filing/sa103s-pdf.ts)) — never inlined into the
Worker bundle.

| File | Form | Tax year | Source (gov.uk) |
| ---- | ---- | -------- | --------------- |
| `SA100-2026.pdf` | SA100 Tax Return | 2025-26 | https://assets.publishing.service.gov.uk/media/69c14d07cfa346b9d4704a8d/SA100-2026.pdf |
| `SA103S-2026.pdf` | SA103S Self-employment (short) | 2025-26 | https://assets.publishing.service.gov.uk/media/69c12ae013101e9908704a53/SA103S-2026.pdf |
| `SA110-2026.pdf` | SA110 Tax calculation summary | 2025-26 | https://assets.publishing.service.gov.uk/media/69c4fc1123fcbcd838a6f6e8/SA110-2026.pdf |

**SA110 is committed but NOT yet included in the output.** It is optional — HMRC calculates the
tax itself for any paper return received by 31 October — and which of its boxes we populate is a
tax judgement Aaron has not confirmed, so `SA110_BOXES_SIGNED_OFF` in
[config/sa110-boxes.ts](../../config/sa110-boxes.ts) gates the pages out entirely. While that flag
is `false` the generated PDF is 11 pages; it becomes 13 when the flag opens. Its own notes
([SA110-Notes-2026](https://assets.publishing.service.gov.uk/media/69c4fc274a06660f0854422a/SA110-Notes-2026.pdf))
carry the working sheet the box 1/box 2 figure comes from, and are worth reading before changing
the selection.

**Provenance / licence:** downloaded from gov.uk (Crown copyright, reusable under the
[Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/)).
The files are committed **byte-for-byte as published** — do not edit them. When HMRC
publishes a new form year, add the new file here and bump `SA_PDF_TEMPLATE_VERSION` in
[config/hmrc-pdf-layout.ts](../../config/hmrc-pdf-layout.ts) (box coordinates can shift
between form years, so the layout is version-tied).

**How they're filled:**
- **SA100** exposes only four AcroForm text fields (`Name` / `UTR` / `NINO` / `Ref`). Three
  are filled by name, then flattened. `Name` is really the **Issue address block** — a
  multiline field under the printed "Issue address" label — so it carries the name *and* the
  address, which is why SA100 box 2 is correctly left blank.
- Everything else on the SA100 is flat, so the date of birth, HMRC office address, the box 2
  and box 21 ticks and the repayment boxes (4–7) are **coordinate text overlays**.
- **SA103S** is *entirely* flat (zero form fields), so even its name/UTR/description header is
  an overlay, alongside the money boxes 9/20/21/25/28/31/38, the 5Q/6Q Yes/No ticks and the
  boxes 5/6 trading dates. Box 25 ("Other capital allowances") is drawn only when the subbie
  has a vehicle claim, and each box's coordinates carry their own sign-off in
  `SA103S_LAYOUT_SIGNED_OFF_BOXES` as well as the global flag below.
- **Pages 0 and 1 of SA100-2026.pdf are NOT part of the return** — page 0 is the "Important
  information…" guidance sheet and page 1 its blank back. The return runs from page 2 (TR 1)
  to page 9 (TR 8), and the generator drops the guidance pages so they aren't posted back.

All coordinates are Aaron-owned regulated content behind `SA103S_PDF_LAYOUT_SIGNED_OFF`. They
are **measured from these files, not hand-tuned**: each cell x-grid is the form's own vector
cell rectangle read out of the page content stream, and each baseline is that cell's bottom
edge plus `HMRC_CELL_BASELINE_DY`. `lib/filing/sa103s-pdf.test.ts` re-derives every one of them
from the templates at CI time, so **swapping in a new form year will fail those tests** rather
than silently shifting figures into neighbouring boxes.

**Money-row gotcha — the leftmost cell holds the printed `£`.** On every money row HMRC draws
its `£` *inside* the row's first 13.7pt cell (inset ~3.7pt from that cell's left edge, the same
inset we use for our own digits), and the two cells after the `•` hold the pre-printed pence
`0 0`. So `cellXs` in `SA103S_BOX_COMBS` lists only the **whole-pound** cells in between —
counting the `£` cell as a digit cell lets an over-long figure print a digit on top of the `£`
instead of failing loud. HMRC's own sizing confirms the reading: box 9 (turnover) has **one
fewer** pound cell than the rest — 5, i.e. £99,999 max — matching the form's printed "turnover
was below £90,000". A CI test pins every printed `£` outside every configured pound cell.
