/**
 * ============================================================================
 *  HMRC TRADE-EXPENSE TAXONOMY — SIGN-OFF GATE
 * ============================================================================
 *
 *  The active expense categories the AI categorise step classifies a subbie's
 *  transactions into, with Aaron's allowability rules as data.
 *
 *  PROVENANCE: Aaron confirmed all nine categories on 31 Jul 2026 (Gmail thread
 *  "RE: The expense category list I need from you — for the automatic
 *  categoriser", after the 31 Jul call). He added none and removed none. Every
 *  `rule` below is his wording, condensed but not reinterpreted. Home working
 *  was removed by product decision on 6 Oct 2026. This is
 *  regulated content: it is never invented, and a change needs his sign-off
 *  rather than a code edit.
 *
 *  THIS FILE, RENDERED, IS THE REFERENCE DOCUMENT HE IS OWED — promised in the
 *  30 Jul email ("I'll turn it into the configuration and send it back to you as
 *  a clean reference document for sign-off"). There is no separate write-up to
 *  keep in sync.
 *
 *  ----------------------------------------------------------------------------
 *  SIGNED OFF 5 Aug 2026. Both go-live steps are done: NEVER_ALLOWABLE is filled
 *  from Aaron's confirmation, and EXPENSE_TAXONOMY_SIGNED_OFF is true.
 *
 *  STILL OPEN, and it does not block the sign-off above:
 *    - Client entertaining has no machine-checkable backstop and never will. Aaron
 *      confirmed on 7 Aug 2026 that it stays a CONFIRMATION QUESTION rather than a
 *      hard block ("2. Agreed with it being a confirmation") — see NEVER_ALLOWABLE.
 *
 *  CAPITAL SPEND IS NO LONGER A SEPARATE ROUTE. Aaron chose the cash basis for
 *  everyone on 7 Aug 2026, so tools, plant and equipment are ordinary expenses in
 *  the year they are paid and go into the box 20 total like any other cost. The one
 *  survivor is a car on actual costs (SA103S box 25), owned by the Tax-correctness
 *  task "Build capital allowances for the car-on-actuals case only".
 *
 *  The library itself is now WIRED: lib/expense-categorize/ is imported by the
 *  admin categorise route (POST /api/admin/bank-statements/[batchId]/categorize,
 *  behind EXPENSE_CATEGORIZE_ENABLED — config/expense-categorize.ts) and, via its
 *  stored proposals, by lib/live-questions/case-proposals.ts's loadCaseProposals,
 *  which both customer dashboard pages read. A category derived from this
 *  taxonomy CAN now reach a customer surface as a question — never as a claim,
 *  since only live-questions can mint a Confirmed.
 *  ----------------------------------------------------------------------------
 */

/** The nine categories. A string union so an unknown id is a compile error. */
export type ExpenseCategoryId =
  | "motor_and_fuel"
  | "tools_and_equipment"
  | "materials"
  | "protective_clothing"
  | "phone_and_internet"
  // Retained only to read historical proposals; absent from the active taxonomy.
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
  /** Whether the amount can be calculated from confirmed inputs. */
  weCalculate: boolean;
}

export const EXPENSE_CATEGORIES: readonly ExpenseCategory[] = [
  {
    id: "motor_and_fuel",
    label: "Motor & fuel",
    rule: "Business element allowable, personal element not. Claim all and reduce by a private-use percentage the customer supplies. For a full-year vehicle, tax, MOT and insurance should appear. Clients forget to include them, so their absence is a question rather than a conclusion.",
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
    hint: "Building and trade materials from merchants and suppliers: timber, pipe, cable, fixings, aggregate, paint.",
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
    rule: "Allowable. Apportion a small personal-use percentage (around 10% is typical) rather than claiming all of it.",
    hint: "Mobile contracts and top-ups, broadband, landline.",
    needsCustomerApportionment: true,

    weCalculate: true,
  },
  {
    id: "travel_and_subsistence",
    label: "Travel, accommodation & food",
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
 *
 * OPEN since 5 Aug 2026. Aaron replied "Agree with all" to the implementation
 * summary put to him that morning, having already confirmed all nine categories on
 * 31 Jul and the never-allowable list in the same reply.
 *
 * What this flag does and does not say. It says the TAXONOMY is signed off — the
 * active categories, their rules, and the deny list. The library IS now
 * wired — the admin categorise route (POST /api/admin/bank-statements/[batchId]/
 * categorise, behind EXPENSE_CATEGORIZE_ENABLED in config/expense-categorize.ts)
 * imports lib/expense-categorize/ directly, and both customer dashboard pages
 * read its stored proposals back via lib/live-questions/case-proposals.ts's
 * loadCaseProposals. A category derived from this taxonomy CAN reach a customer
 * surface as a QUESTION; it never reaches a return as a CLAIM on its own — only
 * the live-questions step can mint a Confirmed. Output remains an estimate and
 * the UI must say so, which never depended on this flag.
 */
export const EXPENSE_TAXONOMY_SIGNED_OFF = true;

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
 *    narrative distinguishes them. It is a confirmation question, full stop —
 *    Aaron confirmed that reading on 7 Aug 2026: "2. Agreed with it being a
 *    confirmation." Until then it was our interpretation, not his ruling.
 *
 * CAPITAL ITEMS ARE ABSENT FOR A DIFFERENT REASON THAN THE THREE ABOVE, and it is
 * no longer that they route elsewhere. Under Aaron's cash basis (7 Aug 2026) a tool
 * or item of plant IS an ordinary allowable expense in the year it is paid, so there
 * is nothing to deny and nothing to set aside — it is classified as
 * `tools_and_equipment` and confirmed like any other cost.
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
