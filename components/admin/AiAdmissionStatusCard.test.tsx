import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { AiAdmissionStatusCard } from "./AiAdmissionStatusCard";

it("identifies CIS budget holds and their next review time to staff", () => {
  const html = renderToStaticMarkup(
    <AiAdmissionStatusCard
      rows={[
        {
          batchId: "synthetic-upload-id",
          family: "cis",
          state: "paused",
          reason: "budget_hold",
          nextAttemptAt: "2026-10-22T20:10:00Z",
        },
      ]}
    />,
  );
  expect(html).toContain("CIS");
  expect(html).toContain("Budget hold. Review AI costs.");
  expect(html).toContain("Next check: 22 Oct 2026, 21:10");
});
