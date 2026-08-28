/**
 * Does a Facebook form's snapshotted consent wording actually PERMIT WhatsApp?
 *
 * Pure and string-only on purpose: this is the one input that decides whether the
 * unattended sender in lib/lead-form/intake.ts opens a channel at all, so it deserves
 * to be assertable without a database or an HTTP request.
 *
 * ⚠️ WHY THIS IS NOT `/whatsapp/i.test(statement)`. That was the first shape, and it
 * scores TRUE on "We will not contact you on WhatsApp" — a wording that says the exact
 * opposite. While the derived value only coloured a database column that was a
 * mislabelled row; once it became the send decision it was a message to a real person
 * on a channel they were told we would not use.
 *
 * THE RULE: the channel must appear in an AFFIRMATIVE clause. Concretely, some clause
 * mentioning WhatsApp must also carry a contact cue ("contact", "message", "send", …)
 * and must carry NO negation or exclusion cue — and no WhatsApp-bearing clause anywhere
 * in the statement may be negated. A negated mention vetoes the whole statement rather
 * than merely failing to qualify, because "we may text you, but not on WhatsApp" is a
 * refusal of the channel however many affirmative clauses surround it.
 *
 * DELIBERATELY CONSERVATIVE, AND IT WILL SOMETIMES SAY NO TO A WORDING THAT MEANT YES.
 * The two errors are not symmetric: a false negative costs an unsent message a human
 * can send by hand from the admin dashboard, while a false positive is an unsolicited
 * WhatsApp to someone who never agreed to one — unrecoverable, and the kind of thing
 * WhatsApp Business Policy suspends senders over. That asymmetry is why bare "no" is in
 * the negation list despite "at no cost" existing, and it is why the runbook tells the
 * operator to eyeball the derived value on the first lead of a new batch rather than
 * trusting this to be clever.
 *
 * NOT a general-purpose consent parser. It answers one question about one channel; a
 * second channel would want its own cue lists, not a `channel` parameter that pretends
 * the vocabulary is shared.
 */

/**
 * "WhatsApp", however it was typed on the form — "whatsapp", "Whats App", "Whats-App".
 * Meta's own form builder does not normalise this and neither do the people writing the
 * wording.
 */
const WHATSAPP = /whats\s*-?\s*app/i;

/**
 * Clause boundaries. Sentence terminators and newlines, PLUS the contrastive
 * conjunctions — "but" and "however" are where an exclusion usually hides, so splitting
 * on them is what lets "we may contact you on WhatsApp, but never by post" stay a YES
 * while "we may contact you by post, but never on WhatsApp" becomes a NO.
 */
const CLAUSE_BOUNDARY = /[.!?;\n]+|\bbut\b|\bhowever\b/i;

/**
 * Cues that turn a mention into an exclusion. Word-bounded so "cannot" and "note" don't
 * collide with "not".
 *
 * "opt out" and "unsubscribe" are DELIBERATELY ABSENT: they describe a right the subbie
 * keeps, not a channel we may not use, and almost every compliant consent statement
 * carries one in the same breath as the channel list. Adding them would reject the
 * wordings this function most needs to accept.
 */
const NEGATION =
  /\b(?:not|never|no|none|except|excepting|excluding|exclude|excludes|without|unless|cannot)\b|n['’]t\b|\bother than\b|\brather than\b|\binstead of\b/i;

/**
 * Cues that make a clause a statement about CONTACTING someone. Required, so a bare
 * "WhatsApp" appearing as, say, a company name or a screenshot caption is not read as
 * permission.
 */
const CONTACT =
  /\b(?:contact(?:ed|ing)?|messages?|messaged|messaging|send|sending|sent|reach|calls?|called|calling|texts?|texted|texting|chat|write|writing|reply|replies|respond|notify|notifications?|updates?|updated|receive|communicate|communications?|get in touch|follow up)\b/i;

/**
 * Whether the wording names WhatsApp as a channel we may actually use.
 *
 * `null`/`undefined`/empty ⇒ false. A batch whose statement we never captured
 * (`lead_import_batches.consent_statement` is NULL for the imported July cohort, source
 * `not_captured`) cannot evidence a permission, so it does not get one.
 */
export function consentNamesWhatsApp(
  statement: string | null | undefined,
): boolean {
  if (!statement) return false;

  const clauses = statement
    .split(CLAUSE_BOUNDARY)
    .filter((clause) => WHATSAPP.test(clause));
  if (clauses.length === 0) return false;

  // A negated mention ANYWHERE vetoes, even if another clause reads affirmatively —
  // "prefer not sending" when the wording pulls both ways.
  if (clauses.some((clause) => NEGATION.test(clause))) return false;

  return clauses.some((clause) => CONTACT.test(clause));
}
