// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { LeadConsentEvidence } from "./LeadConsentEvidence";

it("shows lead-owned wording and the source form without import bookkeeping", () => {
  render(
    <LeadConsentEvidence
      evidence={{
        statement: "We can contact you about your claim.",
        statementSource: "meta_form_definition",
        formId: "f:123",
        formName: "Claim enquiry",
        campaignId: null,
        campaignName: null,
        privacyNoticeUrl: null,
        channel: "meta_lead_ads",
        whatsappNamedInConsent: null,
        configVersion: null,
      }}
    />,
  );
  expect(screen.getByText("We can contact you about your claim.")).toBeTruthy();
  expect(screen.getByText("Claim enquiry")).toBeTruthy();
  expect(screen.getByText("Not recorded")).toBeTruthy();
});
