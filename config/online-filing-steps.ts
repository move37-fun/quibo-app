/** Navigation verified against HMRC's July 2026 teaching examples for 2025/26. */
type FilingParagraph =
  | string
  | {
      before: string;
      link: "hmrc" | "amendment";
      label: string;
      after: string;
    };

type FilingStep = {
  id: string;
  title: string;
  paragraphs: FilingParagraph[];
  images: string[];
  boxes: string[];
};

export const ONLINE_FILING_STEPS: FilingStep[] = [
  {
    id: "start",
    title: "Sign in and choose the right tax year",
    paragraphs: [
      {
        before: "Open HMRC using ",
        link: "hmrc",
        label: "this link",
        after:
          " and sign in to your own account. If you have not registered for Self Assessment, follow the registration instructions there first. Quibo does not create an HMRC account for you.",
      },
      {
        before:
          "Start or continue your 2025/26 return, covering 6 April 2025 to 5 April 2026. Keep this guide open in another tab. If you have already submitted this year’s return, use the ",
        link: "amendment",
        label: "amendment link",
        after: " below instead of sending another return.",
      },
    ],
    images: [] as string[],
    boxes: [] as string[],
  },
  {
    id: "personal",
    title: "Complete ‘Tell us about you’ and ‘Tailor your return’",
    paragraphs: [
      "Check your name, address, National Insurance number and taxpayer details. Answer the residence, student-loan and other personal questions for your own circumstances.",
      "In ‘Tailor your return’, include self-employment for your CIS work. Enter the number of separate businesses you actually run and their names; do not create a separate business for every contractor. If you have no trading name, HMRC’s example uses your own name.",
      "Complete all three tailoring pages. PAYE employment, pensions, property, foreign income, capital gains and reliefs need their own answers and, where applicable, additional sections. This guide covers your self-employment only. Contact support if those sections affect your return and you need help.",
    ],
    images: ["about-you", "tailor-return"],
    boxes: [],
  },
  {
    id: "scope",
    title: "Check the business questions before using the simple route",
    paragraphs: [
      "Under ‘Fill in your return’, open your self-employment business. Answer the turnover-threshold and transition-profit questions from your records, then review the list of special circumstances.",
      "This walkthrough covers the simplified route with annual turnover below £90,000 and no extra adjustments. If you traded for only part of the year, HMRC may test turnover as if you had traded a full year. A shorter trading period can therefore require the full route even if your saved turnover is below £90,000.",
      "Do not select ‘None of these apply’ unless that is true. If HMRC directs you to full accounts, or you have transition profits or circumstances this guide does not cover, contact support before submitting.",
    ],
    images: ["business-scope"],
    boxes: [],
  },
  {
    id: "business",
    title: "Check your business details and accounting dates",
    paragraphs: [
      "Enter a description of your trade, such as carpenter or plumber, and check any business address details HMRC asks for. Answer the business-start and business-ceased questions yourself; Quibo does not infer those dates.",
      "On ‘Accounting details’, enter the date your books or accounts are made up to from your own records. Do not copy an example date if your accounting period or final trading date is different.",
      "These Quibo figures use cash basis. The HMRC question asks whether you used traditional accounting instead of cash basis: these figures correspond to ‘No’. If your actual records use traditional accounting or your accounting period does not match the tax year, get help before using this guide.",
    ],
    images: ["business-details", "accounting-details"],
    boxes: [],
  },
  {
    id: "income",
    title: "Enter your income",
    paragraphs: [
      "On ‘Income’, enter the Turnover shown below into ‘Turnover - takings, fees, sales or money earned by your business’. Use the gross amount before CIS deductions, not just the money that reached your bank.",
      "If this guide supplies Other business income, enter it in ‘Any other business income not included as turnover’. Do not also add it to turnover. If no amount is supplied, check that you have no other business income to declare.",
      "HMRC later asks about ‘Any other business income not already included’ on the adjustments page. Do not enter the same income a second time there.",
      "Leave ‘Trading Income Allowance’ unclaimed when using the expenses and capital allowances shown here. It is an alternative to those deductions, not an extra deduction.",
    ],
    images: ["turnover", "other-income"],
    boxes: ["9", "10"],
  },
  {
    id: "expenses",
    title: "Enter your expenses as one total",
    paragraphs: [
      "On the Income page, at ‘How would you like to record your expenses?’, choose ‘as a single total value’. This reveals ‘Total allowable expenses’ on that same page. Enter the amount shown below there.",
      "The detailed-breakdown option opens a different page with separate cost categories. This guide uses the single-total route. Do not also enter individual expense categories or add materials, mileage, equipment or statement payments again. Work-use adjustments already included in your confirmed total must not be applied a second time.",
      "Compare HMRC’s net profit or net loss with the matching figure below, then select ‘Save and continue’. A loss belongs in the net loss field, not as a negative net profit. If you accidentally selected a detailed breakdown, go back and change to the single-total option.",
    ],
    images: ["total-expenses"],
    boxes: ["20", "21", "22"],
  },
  {
    id: "allowances",
    title: "Enter any supplied car allowances separately",
    paragraphs: [
      "On ‘Capital allowance and balancing charges’, find ‘Zero-emission car allowance’ and ‘Other capital allowances’. Enter the corresponding amount only when this guide supplies one.",
      "These are tax-relief amounts, not purchase prices. Keep the two allowances separate and do not add either to your expense total. Cars do not qualify for Annual Investment Allowance. Equipment costs already included in cash-basis expenses must not be claimed again here.",
      "No amount supplied means Quibo has not supplied that claim. If you think an allowance or balancing charge is missing, contact support before submitting rather than inventing an amount. Complete any remaining fields only if they actually apply.",
    ],
    images: ["capital-allowances"],
    boxes: ["24.1", "25"],
  },
  {
    id: "adjustments",
    title: "Check profit adjustments and losses",
    paragraphs: [
      "On ‘Other tax adjustments’, compare HMRC’s calculated net business profit or net business loss with the matching figure below. These are results to check, not amounts to enter again. HMRC applies personal tax allowances in the overall calculation.",
      "If your return shows a loss, HMRC asks separately whether to use it against other income, carry it back or carry it forward. Quibo has not chosen a loss-relief claim for you. Use HMRC’s guidance or ask a tax adviser before answering those questions. Do not enter zero simply because a figure is absent from this guide.",
      "If earlier losses or additional adjustments apply, use HMRC’s help links or contact support. Review any losses page and select ‘Save and continue’ only once the entries match your records.",
    ],
    images: ["profit-adjustments"],
    boxes: ["28", "31", "32"],
  },
  {
    id: "cis",
    title: "Enter the CIS tax already deducted",
    paragraphs: [
      "On ‘Tax deducted’, enter the CIS deductions shown below in ‘Deductions on payment and deduction statements from contractors - construction industry subcontractors only’.",
      "Check the total against your contractors’ payment and deduction statements for 6 April 2025 to 5 April 2026. CIS deductions are tax already paid; do not subtract them from turnover or claim them as expenses. Select ‘Save and continue’.",
      "If HMRC has already repaid any CIS tax for this year, also answer its separate questions about tax refunded or set off. Quibo’s calculated refund is not a refund you have already received.",
    ],
    images: ["cis-deductions"],
    boxes: ["38"],
  },
  {
    id: "ni",
    title: "Answer the National Insurance questions",
    paragraphs: [
      "On the Class 4 National Insurance page, select an exemption only if it applies to you. This guide does not establish your age or exemption status. HMRC works out the contribution due from your answers.",
      "Review any ‘Any other information’ question and the self-employment summary. Use additional-information fields only for relevant explanations, not to enter financial totals that belong in named fields.",
      "Check the Class 2 National Insurance page when it appears. Voluntary contributions depend on your circumstances and National Insurance record. Do not copy the example’s Yes/No choice or amount. Use HMRC’s help if the registration dates or contribution amount look wrong.",
    ],
    images: ["class4", "class2"],
    boxes: [],
  },
  {
    id: "repayment",
    title: "Complete the rest of the return and your repayment details",
    paragraphs: [
      "Complete every other section HMRC requires, including any other income, reliefs and questions about tax already paid or refunded. These can change the final calculation from Quibo’s estimate.",
      "On ‘Overpaid tax’, answer who should receive any repayment. If you choose yourself, enter your bank or building society name, account-holder name, sort code and account number where asked. Check every digit. The card used to pay Quibo is not a repayment instruction to HMRC.",
      "If you do not have a UK account, follow HMRC’s alternative option. Do not enter someone else’s bank details from a screenshot. HMRC decides whether and how much to repay, taking your wider tax position into account.",
    ],
    images: ["repayment"],
    boxes: [],
  },
  {
    id: "check",
    title: "Check your return and view HMRC’s calculation",
    paragraphs: [
      "Open ‘Check your return’. Resolve incomplete sections or errors and review the self-employment entries against the saved figures in this guide and your supporting records.",
      "Open ‘View your calculation’ and check the full calculation. Other income, student loans, voluntary National Insurance, tax already refunded and other adjustments can explain differences. Quibo’s £99 fee is not a tax credit to enter in the CIS box.",
      "If a difference remains unexplained, return to the relevant section or contact support before submitting. Save a copy of HMRC’s return and calculation for your records.",
    ],
    images: ["check-return", "save-return"],
    boxes: [],
  },
  {
    id: "submit",
    title: "Submit and keep confirmation",
    paragraphs: [
      "Continue to ‘Submit your return’. If HMRC sends you back to ‘Check your return’, complete the missing sections and correct every error first. Then read the final declaration, tick it only if the return is correct and complete, and select ‘Submit’. Complete any re-authentication or further confirmation HMRC asks for.",
      "Keep going until HMRC confirms receipt. Saving the return, viewing the calculation, paying Quibo or opening this guide does not submit it. Save the submission confirmation and reference, together with a copy of the return and calculation.",
      "Check your Self Assessment account for the resulting balance and any repayment action HMRC requires. Do not send another return just because a repayment has not yet arrived.",
    ],
    images: ["submit-return"],
    boxes: [],
  },
] as const;
