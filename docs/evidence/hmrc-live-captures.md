# HMRC online filing screenshots, 21 October 2026

The customer guide uses 30 screenshots captured from a signed-in HMRC Self
Assessment session. Two show the 2025/26 single-total expenses option; 28 show
14 stages of a 2024/25 amendment at desktop and mobile widths. The amendment
captures stop at the unchecked declaration. Nothing was submitted to HMRC.

Before capture, identifiable names, account details, and real amounts were
replaced in the browser with example text or hidden values. The committed PNGs
are byte-for-byte copies of those prepared captures, at their original pixel
dimensions. The amendment entry-point image is a focused browser capture;
all other images are full-page captures. The 50 earlier, potentially sensitive
screenshots remain private in Downloads and are not included here.

The paths and SHA-256 hashes of the 30 committed files are recorded in
[hmrc-live-captures.json](hmrc-live-captures.json). The guide labels the
amendment screens as **2024/25 examples**, even when the customer's table is
for another year, and keeps the customer's own figures next to the matching
fields. The amendment guide is available on filed revisions and from the
original paid guide through its amendment control. The 2025/26 single-total
screenshot replaces the teaching example at that specific guide step. Other
2025/26 teaching screenshots retain their original
[source manifest](hmrc-online-filing-screenshots.json).

Amber outlines in the customer guide are a separate SVG layer, positioned by
the coordinates in `config/hmrc-live-highlights.ts`. The PNGs remain unmarked
and full-size, and the guide links directly to each desktop and mobile original.
The coordinate test checks every image against its original dimensions and
recorded SHA-256 hash. If an HMRC screen is recaptured, review its highlight
coordinates before replacing the corresponding image.

The image and text review looked for personal identifiers and monetary values
in every prepared capture, then visually checked the key field and declaration
pages. Check the assets again before any public release; automated text
recognition cannot prove that every pixel is free of private information.
