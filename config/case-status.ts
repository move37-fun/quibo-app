/**
 * How long we tell a subbie it takes to hear back — and, today, the decision that
 * we do NOT tell them a number.
 *
 * Aaron raised the gap on 3 Jul 2026, reviewing the staging upload flow: as a
 * customer he'd want to check progress and get an indication of how long before
 * a response. The progress half is answerable from what we actually hold. The
 * TIMEFRAME is not — it is a promise about our own turnaround, made to someone
 * who has just handed over their bank statements, and nobody has set one.
 *
 * So this is `null` and the screen says what happens next WITHOUT a duration. A
 * made-up "3 working days" is worse than silence: it is a commitment we would
 * breach on the first busy week, on the one screen a subbie returns to
 * specifically to find out whether we have forgotten them.
 *
 * TO OPEN: set this to Aaron's number, in his words. The UI renders it verbatim,
 * so it is a phrase ("a few working days", "within a week") rather than a
 * count — his answer will not necessarily be a number of days, and forcing it
 * into one would put words in his mouth.
 */
export const CASE_RESPONSE_TIME: string | null = null;

/**
 * How long the AI takes to read one statement, in seconds, and the ONE duration
 * this journey is allowed to quote.
 *
 * ⚠️ THIS IS NOT A SECOND `CASE_RESPONSE_TIME`, and the difference is the whole
 * reason one is null and the other is a number. `CASE_RESPONSE_TIME` is a
 * promise about OUR turnaround: staffing, nobody has set one, and inventing it
 * would commit Aaron to something he never said. This is a measurement of a
 * machine we run, taken from parses that already happened, and a subbie
 * watching a spinner is entitled to know roughly how long it runs for.
 *
 * MEASURED, NOT CHOSEN. Over the 30 real batches (440 files) parsed on
 * quibo-test between 10 and 22 Sep 2026, time from upload to a file's
 * `parsed_at` ran at a median of 12s per statement and a 90th percentile of
 * 17s. 20 covers the 90th percentile with room, which is the side to err on:
 * quoting a fast figure and missing it is worse than quoting a slow one and
 * beating it.
 *
 * ⛔ IT IS AN AVERAGE AND THE COPY MUST SAY SO ("usually about"), never a
 * deadline. A password-protected PDF, a retried hop or a busy model all move
 * it, and the per-file rows on screen remain the authority on where the work
 * has actually got to.
 *
 * TO RE-BASELINE: re-run the same query against real parses once quibo-live has
 * some. Production has run none at the time of writing, so every figure above
 * comes from the test project.
 */
export const PARSE_SECONDS_PER_STATEMENT = 20;
