/**
 * The one body shell every tokenised journey step renders inside.
 *
 * ⛔ `max-w-3xl` IS NOT A FREE CHOICE. It is the floor set by the questions step's
 * `GroupLines` five-column payment row: narrower than this and that row's description
 * column absorbs every pixel the others do not want and wraps character by character.
 * Every step shares the measure so a subbie moving between them sees one page width
 * rather than the content jumping.
 *
 * ⚠️ EXTRACTED 22 SEP 2026 BECAUSE IT HAD ALREADY DRIFTED, TWICE OVER. The literal was
 * hand-written on `/review` and `/return`, and the Documents step
 * (`components/upload/CisStepBody.tsx`) was on `max-w-xl` entirely, roughly 40% narrower
 * than the rest of the journey. That is the drift Gabriel reported as the Documents step
 * not matching the other steps.
 *
 * The earlier `max-w-2xl` narrowing of `bank`/`review`/`return` and its widening back
 * are recorded in `test/journey-shell-width.test.ts`; this constant is what stops the
 * next pass having to do that again. `test/journey-shell-width.test.ts` asserts the
 * VALUE at each call site rather than trusting this export, so a page that stops
 * importing it is still caught.
 *
 * ⚠️ THE QUESTIONS STEP DELIBERATELY DOES NOT USE THIS. Its shell is a flex column
 * (`flex-1 flex-col justify-center gap-4 p-6`) because that page centres a single card
 * when it has nothing to ask. It shares the `max-w-3xl` measure and nothing else, so
 * folding it in here would mean one of the two pages getting padding that is wrong for
 * it.
 */
export const JOURNEY_PAGE_SHELL =
  "mx-auto w-full max-w-3xl px-5 py-10 sm:py-14";
