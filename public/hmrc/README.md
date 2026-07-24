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

**Provenance / licence:** downloaded from gov.uk (Crown copyright, reusable under the
[Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/)).
The files are committed **byte-for-byte as published** — do not edit them. When HMRC
publishes a new form year, add the new file here and bump `SA_PDF_TEMPLATE_VERSION` in
[config/hmrc-pdf-layout.ts](../../config/hmrc-pdf-layout.ts) (box coordinates can shift
between form years, so the layout is version-tied).

**How they're filled:**
- **SA100** has interactive AcroForm text fields for `Name` / `UTR` / `NINO` — filled by
  name, then flattened.
- **SA103S** is a *flat* PDF (no form fields), so boxes 9/20/21/38 are drawn as
  **coordinate text overlays** — those coordinates are Aaron-owned regulated content and
  stay dark behind `SA103S_PDF_LAYOUT_SIGNED_OFF` until he signs them off.
