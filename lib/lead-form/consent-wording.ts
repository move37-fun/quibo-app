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
 * THE QUESTION IT ANSWERS, IN FULL: does the wording name WhatsApp as a channel WE may
 * use to contact THEM, unconditionally? Four separate things have to hold, and the
 * first version of this file only checked the first — which is how "You can message us
 * on WhatsApp if you have any questions", a line offering *us* as contactable, scored
 * as permission to initiate:
 *
 *   1. NOT NEGATED — no "not", "never", "other than", and no verb that negates without
 *      a negative particle ("refrain", "cease", "stop", "no longer").
 *   2. DIRECTED AT THEM — a `you`/`your` as the object of the contact verb (or a
 *      first-person consent frame, "I agree to be contacted on WhatsApp"). An object of
 *      `us`/`me`/`our team` VETOES: that clause describes an inbound channel, not an
 *      outbound permission, and the two read almost identically.
 *   3. SENT BY US — a clause naming third parties, partners or advertisers as the
 *      sender says nothing about what Quibo may do.
 *   4. UNCONDITIONAL — "only if", "separately opt in", "if you choose", "should you
 *      wish" make WhatsApp contingent on a second act the subbie has not performed.
 *      Naming a channel is not the same as naming a channel behind a further tick.
 *
 * A question is never a grant either: a clause terminated by "?" is a form-field label
 * ("Would you like us to message you on WhatsApp?"), not consent.
 *
 * VETO, NOT MERELY "FAILS TO QUALIFY". Any WhatsApp-bearing clause that trips 1–4 or
 * reads as a question sinks the WHOLE statement, even if another clause reads cleanly.
 * Wording that pulls both ways is ambiguous, and ambiguous means do not send.
 *
 * DELIBERATELY CONSERVATIVE IN EVERY ONE OF THOSE DIMENSIONS, AND IT WILL SOMETIMES SAY
 * NO TO A WORDING THAT MEANT YES. The two errors are not symmetric: a false negative
 * costs an unsent message a human can send by hand from the admin dashboard, while a
 * false positive is an unsolicited WhatsApp to someone whose consent never covered it —
 * unrecoverable, and the kind of thing WhatsApp Business Policy suspends senders over.
 * Known false negatives, accepted on that basis rather than overlooked:
 *   - "Reply STOP at any time to stop WhatsApp messages" — a perfectly ordinary and
 *     compliant line, rejected because `stop` is a negating verb cue. Splitting the
 *     sender's "we will stop" from the subbie's "reply STOP" needs subject tracking
 *     this deliberately does not attempt.
 *   - "at no cost" in the same clause as the channel — bare `no` is an exclusion cue.
 *   - A statement that both grants WhatsApp and separately offers it as an inbound
 *     channel ("…and you can message us on WhatsApp too") — the `us` veto is global.
 * The runbook's mitigation is a human reading the derived value on a new batch's first
 * lead, IN BOTH DIRECTIONS — this is not meant to be clever enough to go unwatched.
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
 * Clause boundaries, CAPTURED rather than discarded — the terminator is needed to tell
 * a statement from a question. Sentence terminators and newlines, plus the contrastive
 * conjunctions: "but" and "however" are where an exclusion hides, so splitting on them
 * is what lets "we may contact you on WhatsApp, but never by post" stay a YES while
 * "we may contact you by post, but never on WhatsApp" becomes a NO.
 */
const CLAUSE_BOUNDARY = /([.!?;\n]+|\bbut\b|\bhowever\b)/i;

/**
 * Cues that turn a mention into an exclusion. Word-bounded so "cannot" and "note" don't
 * collide with "not".
 *
 * The second half is VERB-CARRIED negation — "we will refrain from contacting you on
 * WhatsApp" contains no negative particle at all, so the particle list alone read it as
 * permission. See the module doc for the "reply STOP" false negative `stop` buys.
 *
 * "opt out" and "unsubscribe" are DELIBERATELY ABSENT: they describe a right the subbie
 * keeps, not a channel we may not use, and almost every compliant consent statement
 * carries one in the same breath as the channel list. Adding them would reject the
 * wordings this function most needs to accept.
 */
const NEGATION =
  /\b(?:not|never|no|none|except|excepting|excluding|exclude|excludes|without|unless|cannot)\b|n['’]t\b|\bother than\b|\brather than\b|\binstead of\b|\brefrain(?:s|ed|ing)?\b|\bceas(?:e|es|ed|ing)\b|\bstop(?:s|ped|ping)?\b|\bno longer\b/i;

/**
 * Cues that make WhatsApp CONDITIONAL on a further act. A statement that offers the
 * channel only to people who separately opt in is not a statement that this subbie's
 * consent covers it — and the ones who did opt in separately would arrive with the
 * wording that says so.
 */
const CONDITIONAL = /\bonly\s+if\b|\bseparately\s+opt/i;

/** `only …` anywhere in the clause together with an `opt in` — the split form of the above. */
const ONLY = /\bonly\b/i;
const OPT_IN = /\bopt(?:ed|ing)?[-\s]?in\b/i;

/** Optionality framing — a choice being offered, not a permission already given. */
const OPTIONAL_FRAMING =
  /\bif\s+you\s+(?:choose|wish|prefer|would like|want)\b|\bshould\s+you\s+wish\b/i;

/**
 * Someone other than us doing the contacting. Says nothing about what Quibo may do, and
 * is if anything a disclosure that the data goes elsewhere.
 */
const THIRD_PARTY_SENDER =
  /\bthird[-\s]?part(?:y|ies)\b|\b(?:our|selected|trusted)\s+partners\b|\bpartner\s+companies\b|\bother\s+(?:companies|organisations|businesses)\b|\badvertisers?\b/i;

/**
 * Cues that make a clause a statement about CONTACTING someone. Required, so a bare
 * "WhatsApp" appearing as, say, a company name or a screenshot caption is not read as
 * permission. Global, because each occurrence's OBJECT has to be inspected.
 */
const CONTACT_VERBS =
  /\b(?:contact(?:ed|ing|s)?|messages?|messaged|messaging|send|sending|sent|reach|calls?|called|calling|texts?|texted|texting|chat|write|writing|reply|replies|respond|notify|notifications?|updates?|updated|receive|communicate|communications?|get in touch|follow up)\b/gi;

/** The object of a contact verb being US — an inbound channel, never an outbound grant. */
const OBJECT_IS_US =
  /^\W*(?:to\s+|with\s+|back\s+to\s+)?(?:us|me|myself|our\s+(?:team|office|staff))\b/i;

/** The object of a contact verb being THEM. */
const OBJECT_IS_YOU = /\b(?:you|your)\b/i;

/**
 * First-person consent framing — "I agree to be contacted on WhatsApp". The subbie is
 * the recipient by construction, but there is no `you` for OBJECT_IS_YOU to find, and
 * this is one of the two commonest shapes a real form uses.
 */
const FIRST_PERSON_CONSENT =
  /\bI\b[^.]{0,40}\b(?:agree|consent|am happy|would like|confirm)\b/i;
const RECEPTIVE_FORM =
  /\bbe\s+(?:contacted|messaged|called|texted|sent|reached)\b|\breceive\b/i;

/** How a clause addresses its reader, judged per contact verb. */
type Direction =
  /** At least one contact verb takes `you`/`your` as its object. */
  | "addressed"
  /** At least one takes `us`/`me` — an inbound channel. Vetoes. */
  | "inbound"
  /** No contact verb, or none whose object could be read either way. */
  | "absent";

function directionOf(clause: string): Direction {
  let addressed = false;
  for (const match of clause.matchAll(CONTACT_VERBS)) {
    const from = (match.index ?? 0) + match[0].length;
    // A short window, not the rest of the clause: "message us on WhatsApp if you have
    // any questions" contains a `you`, and reading the whole tail would let it satisfy
    // OBJECT_IS_YOU despite the verb's actual object being `us`.
    const object = clause.slice(from, from + 40);
    if (OBJECT_IS_US.test(object)) return "inbound";
    if (OBJECT_IS_YOU.test(object)) addressed = true;
  }
  return addressed ? "addressed" : "absent";
}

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

  // split() with a capturing group interleaves [text, delimiter, text, …], so each
  // clause keeps the punctuation that ended it — which is what makes a question
  // distinguishable from a statement.
  const parts = statement.split(CLAUSE_BOUNDARY);
  const clauses: { text: string; terminator: string }[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    const text = parts[i] ?? "";
    if (WHATSAPP.test(text)) {
      clauses.push({ text, terminator: parts[i + 1] ?? "" });
    }
  }
  if (clauses.length === 0) return false;

  // ANY disqualifying mention sinks the whole statement — see the module doc. Wording
  // that pulls both ways is ambiguous, and ambiguous means do not send.
  for (const { text, terminator } of clauses) {
    if (terminator.includes("?")) return false; // a question, not a grant
    if (NEGATION.test(text)) return false;
    if (THIRD_PARTY_SENDER.test(text)) return false;
    if (CONDITIONAL.test(text)) return false;
    if (OPTIONAL_FRAMING.test(text)) return false;
    if (ONLY.test(text) && OPT_IN.test(text)) return false;
    if (directionOf(text) === "inbound") return false;
  }

  return clauses.some(
    ({ text }) =>
      directionOf(text) === "addressed" ||
      (FIRST_PERSON_CONSENT.test(text) && RECEPTIVE_FORM.test(text)),
  );
}
