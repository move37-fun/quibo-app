import { describe, expect, it } from "vitest";
import { captureAnswersFor } from "./capture-answers";

describe("captureAnswersFor", () => {
  const contact = {
    name: "A Subbie",
    email: "subbie@example.com",
    mobile: "+447700900123",
    consent: true,
  };

  it("records the calculator answers while omitting values the customer was not asked", () => {
    expect(
      captureAnswersFor({
        ...contact,
        trade: "scaffolder",
        selfDescribedTrade: "scaffolder",
        monthlyPay: 3000,
        assetPurchases: 0,
        taxYear: "2025/26",
        taxYearSource: "assumed",
      }),
    ).toEqual([
      expect.objectContaining({
        questionId: "capture.trade",
        value: "scaffolder",
      }),
      expect.objectContaining({
        questionId: "capture.selfDescribedTrade",
        value: "scaffolder",
      }),
      expect.objectContaining({
        questionId: "capture.monthly_pay_net_cis",
        value: 3000,
        unit: "GBP_per_month_net_of_CIS",
      }),
      expect.objectContaining({
        questionId: "capture.assetPurchases",
        value: 0,
      }),
    ]);
  });

  it("does not invent a trade or tax-year answer for a Meta form", () => {
    expect(captureAnswersFor({ ...contact, monthlyPay: 2500 })).toEqual([
      expect.objectContaining({
        questionId: "capture.monthly_pay_net_cis",
        value: 2500,
      }),
    ]);
  });
});
