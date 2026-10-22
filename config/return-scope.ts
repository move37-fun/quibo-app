/** Version the exact wording captured with each post-payment scope decision. */
const VERSION_1 = {
  id: "return.additional_pages",
  version: "1",
  title:
    "Did you have other income or any of these circumstances this tax year?",
  description:
    "Select Yes if you had a PAYE job alongside your CIS work, a partnership, rental income, foreign income, a trust, capital gains, or time living abroad during this tax year. Otherwise, select No.",
  choices: [
    { value: "yes", label: "Yes" },
    { value: "no", label: "No" },
  ],
} as const;

/** Keep older wording immutable so delayed/retried answers retain what was actually shown. */
export interface ReturnScopeQuestionDefinition {
  id: string;
  version: string;
  title: string;
  description: string;
  choices: readonly { value: "yes" | "no"; label: string }[];
}
export const RETURN_SCOPE_QUESTION_VERSIONS: ReadonlyMap<
  string,
  ReturnScopeQuestionDefinition
> = new Map([["1", VERSION_1]]);
export const RETURN_SCOPE_QUESTION = VERSION_1;
