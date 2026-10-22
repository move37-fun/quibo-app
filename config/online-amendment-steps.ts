/** Observed on HMRC's 2024/25 amendment journey on 21 October 2026. */
export const ONLINE_AMENDMENT_STEPS = [
  {
    id: "find-return",
    title: "Find the return to amend",
    paragraphs: [
      "Sign in to your own Self Assessment account and open 'Previously filed returns'. Choose the tax year shown in your revised guide, then select 'Amend this return'. Do not start a second original return.",
      "Check HMRC's amendment time limit and the method for your original return. The screens below show an online amendment. If you filed on paper or through software, follow HMRC's instructions for that method.",
    ],
    images: [
      { file: "00_amend_entry_point", label: "previously filed returns" },
      { file: "01_amendment_welcome", label: "amendment welcome" },
    ],
    boxes: [],
  },
  {
    id: "choose-change",
    title: "Choose what you need to change",
    paragraphs: [
      "If you are correcting an amount already submitted, choose 'Amend a figure(s) you have already submitted' and continue. If you need to add or remove a whole section, use the option that describes your actual change instead.",
      "The amendment progress screen lists the sections of the existing return. Open the self-employment business that matches your revised guide. Other income or relief sections may also need updating if they affect the corrected return.",
    ],
    images: [
      { file: "02_choose_amend_figures", label: "choose amendment reason" },
      { file: "03_amendment_progress", label: "amendment progress" },
    ],
    boxes: [],
  },
  {
    id: "income-expenses",
    title: "Correct self-employment income and expenses",
    paragraphs: [
      "On 'Income', compare the existing entries with the revised figures shown below. Enter the revised Turnover before CIS deductions in 'Turnover - takings, fees, sales or money earned by your business'. Enter Other business income separately only when it is shown below.",
      "Choose 'as a single total value' for expenses and enter the revised Total allowable expenses once. Do not also enter a detailed breakdown or add individual costs again. Check HMRC's net profit against the comparison figure shown below before saving this page.",
      "Do not claim Trading Income Allowance as well as the expenses and capital allowances shown here. Review changes against your own records, not the example's empty fields.",
    ],
    images: [{ file: "04_amend_income", label: "income and expenses" }],
    boxes: ["9", "10", "20", "21"],
  },
  {
    id: "allowances",
    title: "Correct any capital allowances",
    paragraphs: [
      "On 'Capital allowance and balancing charges', compare 'Zero-emission car allowance' and 'Other capital allowances' with the revised figures shown below. Enter an amount only where one is supplied; these amounts are separate from expenses.",
      "Other boxes on this page depend on your own circumstances. Do not copy example choices or invent an amount where none is supplied.",
    ],
    images: [
      { file: "05_amend_capital_allowances", label: "capital allowances" },
    ],
    boxes: ["24.1", "25"],
  },
  {
    id: "adjustments-cis",
    title: "Review adjustments and correct CIS deductions",
    paragraphs: [
      "Review 'Other tax adjustments' and compare the resulting net business profit with the revised figure shown below. Earlier losses, personal use and other adjustments may require answers that this guide does not supply.",
      "On 'Tax deducted', enter your revised CIS deductions in 'Deductions on payment and deduction statements from contractors'. Check the amount against your contractors' statements. CIS is tax already deducted, not an expense or a reduction to turnover.",
    ],
    images: [
      { file: "06_amend_adjustments", label: "tax adjustments" },
      { file: "07_amend_cis_deductions", label: "CIS deductions" },
    ],
    boxes: ["28", "38"],
  },
  {
    id: "check-entries",
    title: "Check the business summary and whole return",
    paragraphs: [
      "Check the self-employment summary, including total taxable profits, against the revised figures shown below and your records. Then open 'Check your return' and resolve any incomplete sections or errors.",
      "Review the whole return, not just the fields Quibo calculated. Employment, other income, reliefs, tax already repaid and National Insurance choices can affect HMRC's final calculation.",
    ],
    images: [
      {
        file: "08_amend_self_employment_summary",
        label: "self-employment summary",
      },
      { file: "09_amend_check_return", label: "check your return" },
    ],
    boxes: ["31"],
  },
  {
    id: "calculation-save",
    title: "Review the calculation and save a copy",
    paragraphs: [
      "Open 'View your calculation' and then the full calculation. Compare HMRC's result with the revised figures and check any difference before continuing.",
      "On 'Save your return', save a copy of the amended return and calculation for your records. Saving a copy does not submit the amendment.",
    ],
    images: [
      { file: "10_amend_calculation_summary", label: "calculation summary" },
      { file: "11_amend_full_calculation", label: "full calculation" },
      { file: "12_amend_save_return", label: "save your return" },
    ],
    boxes: [],
  },
  {
    id: "submit-amendment",
    title: "Review and submit your amendment",
    paragraphs: [
      "At HMRC's declaration, check that every answer is correct and complete. Tick the declaration and select 'Submit' only when you are ready to send the amendment to HMRC. Follow any further sign-in or confirmation steps HMRC presents.",
      "Keep the confirmation or proof that HMRC received the amendment. The screenshot shows the declaration before submission. Your amendment is not filed just because you saved the return or opened this guide.",
    ],
    images: [
      { file: "13_amend_declaration_stop_here", label: "final declaration" },
    ],
    boxes: [],
  },
] as const;
