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

/**
 * Aaron's worked example — fabricated, staging-review-only. Never real PII.
 *
 * `satisfies` rather than a type annotation: it still checks the shape against
 * `Sa103sReturnInput`, but keeps the literal type, so callers spreading `.personal` get the
 * PRINTED member of the union rather than the union itself.
 */
export const SAMPLE_RETURN_INPUT = {
  figures: {
    turnover: 48_000,
    totalAllowableExpenses: 12_000,
    cisDeducted: 9_600,
    // No car on actuals in this worked example.
    capitalAllowances: 0,
    zeroEmissionCarAllowance: 0,
    otherBusinessIncome: 0,
  },
  personal: {
    // Printed, because the whole point of the staging preview is to show Aaron the SA100
    // identity block rendered. NOTE the trap this sample has already caused once: on 4 Aug 2026
    // a throwaway script reused this `personal` block with Andrew Bain's real figures, and the
    // return that reached Aaron carried a fabricated UTR, NI number and bank account while
    // looking entirely genuine. Never pair this block with real figures — a return for someone
    // whose identifiers we do not hold belongs on the `handwritten` route.
    identifiers: "printed",
    // Rest-of-UK, so the sample exercises the same bands the great majority of
    // subbies get. A Scottish sample would quietly change every SA110 figure Aaron
    // reviews against, which is not what this preview is for.
    region: "rest_of_uk",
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
    // The nine TR2 answers. Self-employment Yes and everything else No is the ONLY answer set
    // this flow can produce a return for — anything else is refused at the route — so the
    // preview shows exactly what a supported return looks like. The Yes paths are exercised in
    // lib/filing/sa103s-pdf.test.ts rather than by changing the sample.
    supplementaryPages: {
      employment: false,
      selfEmployment: true,
      partnership: false,
      ukProperty: false,
      foreign: false,
      trusts: false,
      capitalGains: false,
      residence: false,
      additionalInformation: false,
    },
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
} satisfies Sa103sReturnInput;
