import { describe, expect, it } from "vitest";
import { consentNamesWhatsApp } from "./consent-wording";

/**
 * The load-bearing case is the NEGATED one: `/whatsapp/i.test(...)` — the shape this
 * replaced — scored true on "we will not contact you on WhatsApp", and since the gate in
 * lib/lead-form/intake.ts now sends on this value, that is a message to someone told we
 * would not send one.
 *
 * The false-negative cases are asserted too, deliberately: they are the accepted cost of
 * a conservative matcher, and pinning them stops someone "fixing" one by loosening the
 * rule without noticing which way the asymmetry runs.
 */
describe("consentNamesWhatsApp", () => {
  it("accepts the wording a Meta form actually carries", () => {
    expect(
      consentNamesWhatsApp(
        "By submitting this form you agree that Quibo may contact you by phone, text, email or WhatsApp about your CIS tax refund. You can opt out at any time.",
      ),
    ).toBe(true);
  });

  it("accepts a bare affirmative sentence about the channel", () => {
    expect(
      consentNamesWhatsApp("We'll send your upload link on WhatsApp."),
    ).toBe(true);
  });

  it("REFUSES an explicitly negated mention", () => {
    // The exact string the old regex passed.
    expect(consentNamesWhatsApp("We will not contact you on WhatsApp.")).toBe(
      false,
    );
  });

  it("REFUSES a contracted negation", () => {
    expect(consentNamesWhatsApp("We won't message you on WhatsApp.")).toBe(
      false,
    );
  });

  it("REFUSES a mention excluded by a contrastive clause", () => {
    // "but" is a clause boundary precisely so the exclusion binds to the channel it
    // actually excludes rather than being diluted by the affirmative half.
    expect(
      consentNamesWhatsApp(
        "We may contact you by phone, text or email, but never on WhatsApp.",
      ),
    ).toBe(false);
  });

  it("keeps a YES when the contrastive clause excludes a DIFFERENT channel", () => {
    expect(
      consentNamesWhatsApp(
        "We may message you on WhatsApp, but never by post.",
      ),
    ).toBe(true);
  });

  it("REFUSES an exclusion phrased without the word 'not'", () => {
    expect(
      consentNamesWhatsApp(
        "We may contact you by any channel other than WhatsApp.",
      ),
    ).toBe(false);
  });

  it("lets a negated mention veto an affirmative one elsewhere", () => {
    // Ambiguous wording, so: prefer not sending.
    expect(
      consentNamesWhatsApp(
        "We may message you on WhatsApp. We will not use WhatsApp for marketing.",
      ),
    ).toBe(false);
  });

  it("REFUSES a mention that is not about contacting anyone", () => {
    // No negation here at all — this one is refused purely by the requirement that the
    // clause be ABOUT contacting someone, which is what stops an incidental brand
    // mention reading as permission.
    expect(consentNamesWhatsApp("Powered by WhatsApp Business.")).toBe(false);
  });

  it("matches the channel however it was typed on the form", () => {
    expect(consentNamesWhatsApp("We may message you on Whats App.")).toBe(true);
    expect(consentNamesWhatsApp("We may message you on Whats-App.")).toBe(true);
  });

  it("REFUSES a statement that never mentions the channel", () => {
    expect(
      consentNamesWhatsApp(
        "You agree that we may contact you by phone, text or email.",
      ),
    ).toBe(false);
  });

  it("REFUSES a wording we never captured", () => {
    // `lead_import_batches.consent_statement` is NULL for the imported July cohort
    // (source `not_captured`): no evidence, so no permission.
    expect(consentNamesWhatsApp(null)).toBe(false);
    expect(consentNamesWhatsApp(undefined)).toBe(false);
    expect(consentNamesWhatsApp("")).toBe(false);
  });

  // ---- DIRECTION: who is contacting whom ---------------------------------
  //
  // Every miss in this group was a FALSE POSITIVE — the unrecoverable direction —
  // because a clause can name WhatsApp, carry a contact verb and no negation at all
  // while granting nothing. The first version of the matcher passed all six.

  it("REFUSES an inbound channel offered to the subbie", () => {
    // Us being contactable, not permission to initiate. Note the trailing "if you
    // have any questions": a `you` IS present in the clause, which is why the object
    // of the verb is inspected in a short window rather than the whole tail.
    expect(
      consentNamesWhatsApp(
        "You can message us on WhatsApp if you have any questions.",
      ),
    ).toBe(false);
  });

  it("REFUSES a bare inbound instruction with a number", () => {
    expect(consentNamesWhatsApp("Message us on WhatsApp: 07700 900123.")).toBe(
      false,
    );
  });

  it("REFUSES a question — a form-field label is not a grant", () => {
    // A separate optional field's label. The clause survives negation, direction and
    // conditionality; only the "?" tells it apart from consent.
    expect(
      consentNamesWhatsApp("Would you like us to message you on WhatsApp?"),
    ).toBe(false);
  });

  it("REFUSES a third party as the sender", () => {
    // Says nothing about what Quibo may do — if anything it discloses that the data
    // goes elsewhere.
    expect(
      consentNamesWhatsApp("Third parties will contact you on WhatsApp."),
    ).toBe(false);
  });

  // ---- VERB-CARRIED NEGATION ---------------------------------------------

  it("REFUSES a negation carried by the verb rather than a particle", () => {
    // No "not", "never" or "n't" anywhere in it.
    expect(
      consentNamesWhatsApp("We will refrain from contacting you on WhatsApp."),
    ).toBe(false);
  });

  it("REFUSES 'we will no longer' and 'we have ceased'", () => {
    expect(
      consentNamesWhatsApp("We will no longer message you on WhatsApp."),
    ).toBe(false);
    expect(
      consentNamesWhatsApp("We have ceased contacting customers on WhatsApp."),
    ).toBe(false);
  });

  // ---- CONDITIONALITY ------------------------------------------------------

  it("REFUSES permission made conditional on a separate opt-in", () => {
    // Conditional read as unconditional was the subtlest of the six: naming a channel
    // behind a further tick is not naming it as a channel for the service.
    expect(
      consentNamesWhatsApp(
        "We will only send WhatsApp messages to customers who separately opt in.",
      ),
    ).toBe(false);
  });

  it("REFUSES 'only if' and optionality framing", () => {
    expect(
      consentNamesWhatsApp("We will contact you on WhatsApp only if you ask."),
    ).toBe(false);
    expect(
      consentNamesWhatsApp(
        "We can message you on WhatsApp if you choose that option.",
      ),
    ).toBe(false);
    expect(
      consentNamesWhatsApp(
        "Should you wish, we will send your link on WhatsApp.",
      ),
    ).toBe(false);
  });

  it("keeps the opt-out sentence from vetoing the channel list", () => {
    // "opt out" / "unsubscribe" describe a right the subbie keeps, not a channel we
    // may not use — treating them as exclusions would reject nearly every compliant
    // statement.
    expect(
      consentNamesWhatsApp(
        "I agree to be contacted on WhatsApp; I can unsubscribe at any time.",
      ),
    ).toBe(true);
  });
});
