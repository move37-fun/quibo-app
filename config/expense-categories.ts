/**
 * ============================================================================
 *  HMRC TRADE-EXPENSE TAXONOMY — SIGN-OFF GATE
 * ============================================================================
 *
 *  The nine expense categories the AI categorise step classifies a subbie's
 *  transactions into, with Aaron's allowability rules as data.
 *
 *  PROVENANCE: Aaron confirmed all nine categories on 31 Jul 2026 (Gmail thread
 *  "RE: The expense category list I need from you — for the automatic
 *  categoriser", after the 31 Jul call). He added none and removed none. Every
 *  `rule` below is his wording, condensed but not reinterpreted. This is
 *  regulated content: it is never invented, and a change needs his sign-off
 *  rather than a code edit.
 *
 *  THIS FILE, RENDERED, IS THE REFERENCE DOCUMENT HE IS OWED — promised in the
 *  30 Jul email ("I'll turn it into the configuration and send it back to you as
 *  a clean reference document for sign-off"). There is no separate write-up to
 *  keep in sync.
 *
 *  ----------------------------------------------------------------------------
 *  GOING LIVE (both steps, in this order):
 *    1. Fill NEVER_ALLOWABLE. The gate test refuses to let step 2 happen while
 *       it is empty.
 *    2. Flip EXPENSE_TAXONOMY_SIGNED_OFF to true.
 *  ----------------------------------------------------------------------------
 */

/** The nine categories. A string union so an unknown id is a compile error. */
export type ExpenseCategoryId =
  | "motor_and_fuel"
  | "tools_and_equipment"
  | "materials"
  | "protective_clothing"
  | "phone_and_internet"
  | "use_of_home"
  | "travel_and_subsistence"
  | "professional_fees"
  | "other";

export interface ExpenseCategory {
  id: ExpenseCategoryId;
  /** Customer-facing label. */
  label: string;
  /**
   * Aaron's allowability and apportionment rule, in his words.
   *
   * NEVER PUT THIS IN A PROMPT. These describe *claiming* practice ("in
   * practice we claim for workwear"), and this step only *classifies*. Handing
   * claim-practice language to a classifier invites it to make claim decisions
   * that belong to the customer. Use `hint` for the prompt.
   */
  rule: string;
  /**
   * What kind of spend falls in this category. This is the text the classifier
   * sees — descriptive, with no allowability or claiming language.
   */
  hint: string;
  /**
   * True when the claimable amount needs a private-use percentage that only the
   * customer can supply. Aaron will not supply one on their behalf.
   */
  needsCustomerApportionment: boolean;
  /**
   * False when we must never compute the amount ourselves. Only `use_of_home`:
   * Aaron, explicitly, "We don't want to get involved in calculating this."
   */
  weCalculate: boolean;
}

export const EXPENSE_CATEGORIES: readonly ExpenseCategory[] = [
  {
    id: "motor_and_fuel",
    label: "Motor & fuel",
    rule: "Business element allowable, personal element not. Claim all and reduce by a private-use percentage the customer supplies. For a full-year vehicle, tax, MOT and insurance should appear — clients forget to include them, so their absence is a question rather than a conclusion.",
    hint: "Fuel, vehicle repairs and servicing, vehicle tax, MOT, vehicle insurance, breakdown cover, parking for a job.",
    needsCustomerApportionment: true,
    weCalculate: true,
  },
  {
    id: "tools_and_equipment",
    label: "Tools & equipment",
    rule: "Fully allowable. Usually no adjustment.",
    hint: "Hand tools, power tools, equipment hire, blades and consumable tooling, tool storage.",
    needsCustomerApportionment: false,
    weCalculate: true,
  },
  {
    id: "materials",
    label: "Materials",
    rule: "Fully allowable. Usually no adjustment.",
    hint: "Building and trade materials from merchants and suppliers — timber, pipe, cable, fixings, aggregate, paint.",
    needsCustomerApportionment: false,
    weCalculate: true,
  },
  {
    id: "protective_clothing",
    label: "Protective clothing",
    rule: "Fully allowable for safety equipment, e.g. steel toecap boots. In practice we also claim workwear such as cheap joggers or overalls. Usually no adjustment unless someone is claiming designer brands to work in.",
    hint: "Safety boots, hard hats, gloves, hi-vis, goggles, ear defenders, overalls and workwear.",
    needsCustomerApportionment: false,
    weCalculate: true,
  },
  {
    id: "phone_and_internet",
    label: "Phone & internet",
    rule: "Allowable. Apportion a small personal-use percentage — around 10% is typical — rather than claiming all of it.",
    hint: "Mobile contracts and top-ups, broadband, landline.",
    needsCustomerApportionment: true,
    weCalculate: true,
  },
  {
    id: "use_of_home",
    label: "Use of home",
    rule: "Allowable. Either the HMRC flat rate or the customer supplies the business element. We do not calculate this — the customer chooses the flat rate or gives us the figure.",
    hint: "Household costs where part of the home is used for the business — a share of energy, council tax, rent or insurance.",
    needsCustomerApportionment: true,
    weCalculate: false,
  },
  {
    id: "travel_and_subsistence",
    label: "Travel & subsistence",
    rule: "Allowable, and a grey area. Where it is derived from bank statements, include it and ask the customer to confirm.",
    hint: "Train, bus, tram and taxi fares, congestion and toll charges, overnight accommodation for a job, food while working away.",
    needsCustomerApportionment: false,
    weCalculate: true,
  },
  {
    id: "professional_fees",
    label: "Professional fees",
    rule: "Allowable if business related.",
    hint: "Accountancy and bookkeeping, trade body membership, public liability and trade insurance, certification and licensing, legal fees for the business.",
    needsCustomerApportionment: false,
    weCalculate: true,
  },
  {
    id: "other",
    label: "Other",
    rule: "The governing test is whether the expense is wholly and exclusively for business purposes. If it is, it is allowable; if it is not, apportion where appropriate or disallow.",
    hint: "A business cost that clearly belongs on the return but fits none of the categories above.",
    needsCustomerApportionment: false,
    weCalculate: true,
  },
];

/**
 * Global gate. While `false`, no figure derived from this taxonomy may reach a
 * customer surface or a return. Same shape as `RATES_SIGNED_OFF` in
 * config/trade-rates.ts and `BANK_FEED_ENABLED` in config/bank-feed.ts: the
 * dangerous path stays closed by default and opens as a deliberate, reviewable
 * one-line change.
 */
export const EXPENSE_TAXONOMY_SIGNED_OFF = false;

/**
 * Spend that is NEVER allowable, whatever the classifier thinks.
 *
 * PROVENANCE: put to Aaron on 5 Aug 2026 as a list to strike through and add to;
 * he replied "Never allowable list is correct" (5 Aug 2026, 20:21) and struck
 * nothing. Regulated content — a change needs his sign-off, not a code edit.
 *
 * Why the general test is not enough on its own: Aaron gave us "wholly and
 * exclusively for business purposes", which is sufficient for a human applying
 * judgement and is NOT machine-checkable. A classifier reading a bank narrative
 * can check "a parking fine is never allowable"; it cannot check "wholly and
 * exclusively". The two do different jobs and only one of them is enforceable
 * here.
 *
 * Entries are lowercase substrings matched case-insensitively against the
 * normalised merchant key and each line's description (`matchNeverAllowable`
 * uses `text.includes(entry)`).
 *
 * CHOSEN FOR PRECISION, NOT COVERAGE, because `includes` is blunt. "fine" would
 * match "Fine Foods"; "drawings" would match the draughtsman supplier "Technical
 * Drawings Ltd"; "congestion charge" would deny the base charge, which IS
 * allowable travel — only its penalty is not. A false positive here UNDER-claims:
 * the safe direction, but still a wrong return, and nothing on screen looks off.
 * So entries are specific multi-word strings and the list is deliberately narrow.
 *
 * THREE OF AARON'S SEVEN ITEMS ARE NOT REACHABLE THIS WAY, and this comment says
 * so rather than letting the list imply otherwise:
 *  - Ordinary non-protective clothing and non-business food are judgements about
 *    what a transaction was FOR. They stay inside `protective_clothing` and
 *    `travel_and_subsistence`, both of which force customer confirmation of
 *    anything read off a statement — the control Aaron himself named.
 *  - CLIENT ENTERTAINING has no mechanism at all. A restaurant line is
 *    entertaining or subsistence depending on who was at the table, and no
 *    narrative distinguishes them. It is a confirmation question, full stop.
 *  - CAPITAL ITEMS ARE DELIBERATELY ABSENT. Denying them would discard a
 *    legitimate claim: Aaron's own caveat is "for assets we need to remember to
 *    claim capital allowances". They route to the AIA/WDA relief instead — see
 *    the `capital_item` outcome in lib/expense-categorise/types.ts.
 */
export const NEVER_ALLOWABLE: readonly string[] = [
  // Fines and penalties. Never allowable however the narrative is printed.
  "parking fine",
  "penalty charge notice",
  "fixed penalty",
  "late filing penalty",
  "speeding fine",
  "congestion charge penalty",
  // The trader's own drawings or wages — a withdrawal, not a business expense.
  // Qualified rather than a bare "drawings", which hits genuine suppliers.
  "owner drawings",
  "proprietor drawings",
  // The trader's personal tax and National Insurance.
  "hmrc self assessment",
  "payment on account",
  "national insurance",
  "class 2 nic",
  "class 4 nic",
];

/** The category with this id, or `undefined`. Never guesses a fallback. */
export function expenseCategoryById(id: string): ExpenseCategory | undefined {
  return EXPENSE_CATEGORIES.find((category) => category.id === id);
}
