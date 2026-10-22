/** Online destinations are teaching labels, not paper box numbers or a second calculation. */
export const ONLINE_FILING_FIELDS: Readonly<
  Record<
    string,
    {
      section: string;
      label: string;
      onlineQuestion: string;
      instruction: string;
      comparison?: boolean;
    }
  >
> = {
  "9": {
    section: "Income",
    label: "Turnover",
    onlineQuestion:
      "Turnover - takings, fees, sales or money earned by your business:",
    instruction:
      "Enter your gross business income before CIS deductions. Include the materials income already counted in this total.",
  },
  "10": {
    section: "Income",
    label: "Other business income",
    onlineQuestion: "Any other business income not included as turnover:",
    instruction:
      "Enter separately from turnover, only if an amount is supplied.",
  },
  "20": {
    section: "Expenses",
    label: "Total allowable expenses",
    onlineQuestion: "Total allowable expenses: (optional)",
    instruction:
      "Choose ‘as a single total value’. Enter this total once, without also entering individual costs.",
  },
  "24.1": {
    section: "Capital allowances and balancing charges",
    label: "Zero-emission car allowance",
    onlineQuestion: "Zero-emission car allowance: (optional)",
    instruction:
      "Enter this allowance only when supplied. Do not enter the car’s purchase price or deduct the allowance again as an expense.",
  },
  "25": {
    section: "Capital allowances and balancing charges",
    label: "Other capital allowances",
    onlineQuestion: "Other capital allowances: (optional)",
    instruction:
      "Enter the supplied writing-down allowance for your car, separately from expenses and any zero-emission allowance.",
  },
  "38": {
    section: "Tax deducted",
    label: "CIS deductions",
    onlineQuestion:
      "Deductions on payment and deduction statements from contractors - construction industry subcontractors only: (optional)",
    instruction:
      "Enter tax taken from your payments by contractors. This is tax already paid, not an expense.",
  },
  "21": {
    section: "Income summary",
    label: "Net profit",
    onlineQuestion: "Net profit:",
    instruction:
      "Compare with HMRC’s result after subtracting expenses from business income.",
    comparison: true,
  },
  "22": {
    section: "Income summary",
    label: "Net loss",
    onlineQuestion: "Net loss:",
    instruction:
      "Compare with HMRC’s result when expenses exceed business income. This is a positive loss amount, not another expense to enter.",
    comparison: true,
  },
  "28": {
    section: "Other tax adjustments",
    label: "Net business profit for tax purposes",
    onlineQuestion: "Net business profit for tax purposes:",
    instruction:
      "Compare after capital allowances. Additional adjustments can change this figure.",
    comparison: true,
  },
  "31": {
    section: "Self-employment summary",
    label: "Total taxable profits",
    onlineQuestion: "Total taxable profits from this business:",
    instruction:
      "Compare before your personal allowance. Earlier losses or other income can change HMRC’s result.",
    comparison: true,
  },
  "32": {
    section: "Self-employment summary",
    label: "Net business loss for tax purposes",
    onlineQuestion: "Net business loss for tax purposes:",
    instruction:
      "Compare after capital allowances. Choose how to use any loss separately on HMRC’s return.",
    comparison: true,
  },
};
