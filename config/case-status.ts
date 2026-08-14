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
