/**
 * The shared body width for the token journey. Questions needs room for its
 * payment tables beside the summary sidebar, and the adjacent steps use the
 * same measure so the page does not jump in width between steps.
 *
 * Questions keeps a separate flex shell to center an empty-state card, but
 * `test/journey-shell-width.test.ts` checks that it uses the same width.
 */
export const JOURNEY_PAGE_SHELL =
  "mx-auto w-full max-w-6xl px-5 py-10 sm:py-14";
