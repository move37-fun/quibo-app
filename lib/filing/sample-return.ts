/**
 * Fabricated SAMPLE input for the staging-only prepared-return preview.
 *
 * These are made-up figures + made-up personal details (Aaron's worked example), NOT real
 * taxpayer data. Their sole purpose is to let Aaron review the RENDERED SA100 + SA103S output
 * on staging without enabling the customer-facing PII flow. The real-case data path (which
 * collects a subbie's actual UTR / NI / address) is a SEPARATE, currently-unbuilt flow gated
 * on a PII encryption/retention design — nothing here touches real data or persists anything.
 */

import type { Sa103sReturnInput } from "@/lib/filing/sa103s-return";

/** Aaron's worked example — fabricated, staging-review-only. Never real PII. */
export const SAMPLE_RETURN_INPUT: Sa103sReturnInput = {
  figures: {
    turnover: 48_000,
    totalAllowableExpenses: 12_000,
    cisDeducted: 9_600,
  },
  personal: {
    fullName: "Sample Subbie",
    utr: "1234567890",
    nino: "QQ123456C",
    dateOfBirth: "1985-03-07",
    address: {
      line1: "1 Example Street",
      town: "Newcastle",
      postcode: "NE1 1AA",
    },
    // SA103S box 2. Same as the correspondence postcode here, which is the common case for a
    // subbie working out of their home — but it is a separate answer, not a copy.
    businessPostcode: "NE1 1AA",
    businessDescription: "Plumber",
    taxYear: "2025-26",
    // SA103S 5Q/6Q. "No" to both is the common case Aaron describes (traded the whole year),
    // so the preview shows the two `No` ticks and leaves boxes 5 and 6 empty. The Yes+date
    // paths are exercised by lib/filing/sa103s-pdf.test.ts rather than by changing the sample.
    trading: { startedInYear: false, ceasedInYear: false },
    // Populated so the staging preview exercises SA100 boxes 4–7 and Aaron can sign off the
    // repayment-box placement too. Deliberately obvious dummy values, and note the leading
    // zeros — they are exactly what a numeric type would silently destroy.
    bankDetails: {
      bankName: "Example Bank plc",
      accountHolder: "Sample Subbie",
      sortCode: "004455",
      accountNumber: "01234567",
    },
  },
};
