import type { FilingStatus } from "./types";
export type RevisionPdfContext = {
  version: number;
  filingStatus: FilingStatus;
};
export const AMENDMENT_GUIDANCE_URL =
  "https://www.gov.uk/self-assessment-tax-returns/corrections";
export const AMENDMENT_GUIDANCE =
  "Updating answers in Quibo does not amend your return with HMRC. Check GOV.UK for the process and time limits that apply to how you filed. For a paper amendment, send corrected pages to the address on your Self Assessment paperwork, with amendment, your name and UTR on each page. Use HMRC’s corrected official pages for a paper amendment; the Quibo filing table is a reference for your figures.";
export const REVISED_BEFORE_FILING_GUIDANCE =
  "Use this revised version when filing. Check every figure, then transfer the figures and complete your personal details on HMRC's online Self Assessment service. Quibo does not file your return with HMRC.";
export function revisionTitle(revision: RevisionPdfContext): string {
  return revision.filingStatus === "filed"
    ? `Amendment, revision ${revision.version}`
    : `Revised return ${revision.version}, prepared before filing`;
}
