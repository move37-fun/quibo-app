/**
 * The TR2 hints and their sign-off gate.
 *
 * The first test pinned the gate SHUT until 2026-08-21 — nothing rendered, so
 * unreviewed wording could not reach a subbie about to sign a return. Aaron has
 * now reviewed it and the gate is open, so that test pins the opposite: the hints
 * are live and `tr2HintFor` is still the only way they get there. That makes
 * every other assertion here MORE load-bearing than it was, not less, since the
 * strings they guard are now on the form. They guard the drafting rules stated in
 * config/tr2-hints.ts, because a hint that quietly loses its correction is
 * indistinguishable from one that never had it — and the whole reason these
 * exist is that a misread question produces a wrong answer that looks perfect.
 */

import { describe, expect, it } from "vitest";
import { SA100_TR2_QUESTIONS } from "@/config/hmrc-pdf-layout";
import {
  SA100_TR2_HINTS,
  TR2_HINTS_SIGNED_OFF,
  tr2HintFor,
} from "@/config/tr2-hints";

describe("TR2 hints — the sign-off gate", () => {
  it("shows Aaron's reviewed wording, now that the gate is open", () => {
    // Inverted on 2026-08-21 when the gate opened (his review of 2026-08-18 was
    // the sign-off condition). Pinning it open is not ceremony: it fails if the
    // gate is closed again without this test being revisited, and it fails if
    // `tr2HintFor` stops returning the reviewed string for a question — which is
    // how a hint would go missing from the form by an edit to the accessor
    // rather than to the strings below.
    expect(TR2_HINTS_SIGNED_OFF).toBe(true);
    for (const { key } of SA100_TR2_QUESTIONS) {
      expect(tr2HintFor(key)).toBe(SA100_TR2_HINTS[key]);
    }
  });

  it("has a hint written for every question that is asked", () => {
    // The Record type already makes a missing key a compile error; this catches
    // the runtime shape of the same drift — a key present but blank.
    for (const { key, label } of SA100_TR2_QUESTIONS) {
      const hint = SA100_TR2_HINTS[key];
      expect(hint, `no hint for "${label}"`).toBeTruthy();
      expect(hint.trim().length).toBeGreaterThan(20);
    }
  });

  it("writes no hint that is only the heading again", () => {
    // A hint that restates "UK property" as "UK property" is worse than none: it
    // occupies the space where the explanation should be.
    for (const { key, label } of SA100_TR2_QUESTIONS) {
      expect(SA100_TR2_HINTS[key].toLowerCase()).not.toBe(label.toLowerCase());
    }
  });

  it("never tells the subbie which answer to give", () => {
    // Drafting rule 3. These are the phrasings that turn a hint into an
    // instruction, and an instruction here is us answering a tax question on
    // someone else's signed return — exactly what PR #213 was overruled for.
    for (const { key, label } of SA100_TR2_QUESTIONS) {
      expect(
        SA100_TR2_HINTS[key],
        `"${label}" instructs an answer`,
      ).not.toMatch(/\b(answer|say|tick|choose|select|put) (yes|no)\b/i);
    }
  });

  it("corrects the CIS-is-a-job misread on the Employment question", () => {
    // The single most likely wrong answer on this page: tax was deducted before
    // they were paid, so a subbie can reasonably believe they were employed. A Yes
    // here needs SA102 pages this flow cannot produce.
    //
    // Aaron kept the correction and changed only how it is put. His wording,
    // 2026-08-18: "I'd change the last sentence slightly so we don't say CIS work
    // is 'not a job'" — so the hint now routes them to self-employment instead of
    // denying that their work is a job, which is a claim we do not need to make.
    expect(SA100_TR2_HINTS.employment).toMatch(/cis/i);
    expect(SA100_TR2_HINTS.employment).toMatch(/p60|p45|payslip/i);
    expect(SA100_TR2_HINTS.employment).toMatch(/self-employment/i);
    expect(SA100_TR2_HINTS.employment).not.toMatch(/is not a job/i);
  });

  it("never states a definitive No where an exception can exist", () => {
    // Aaron's general rule, 2026-08-18: the hint should help the subcontractor
    // "recognise whether something might apply, rather than make a definitive tax
    // decision for them where there can be exceptions", and "'likely No' or 'ask
    // us' is safer than stating categorically that the answer is No".
    //
    // ⚠️ THIS REPLACED THREE ASSERTIONS THAT DEMANDED THE OPPOSITE, and the
    // replacement is the point rather than a side effect:
    //   - capitalGains had to match /van|tools/, pinning "your van or your tools
    //     does not count here". He removed it: "I don't want us categorically
    //     saying that vans and tools do not count, as there can be exceptions
    //     depending on the circumstances."
    //   - trusts had to match /beneficiary/, pinning "if nobody has ever told you
    //     that you are a beneficiary of one, it is No" — a definitive answer
    //     resting on an assumption.
    //   - residence had to match /lived and worked in the uk/, pinning "If you
    //     have lived and worked in the UK all year, it is No" — which he said is
    //     "broader than simply whether they lived in the UK for the whole year".
    //
    // Each of those pinned wording he has now overruled. Do NOT restore them
    // without a newer reply from him; the sign-off is the most recent one.
    const definitiveNo =
      /\bit is No\b|\bdoes not count here\b|\bis not income\b/;
    for (const { key, label } of SA100_TR2_QUESTIONS) {
      expect(
        SA100_TR2_HINTS[key],
        `"${label}" states a flat No where an exception may exist`,
      ).not.toMatch(definitiveNo);
    }
  });

  it("offers a route to ask us on the four questions he softened", () => {
    // ukProperty, foreign, trusts and residence each end in "ask us" in his
    // wording. That escape hatch IS the correction: without it the hint is still
    // the definitive answer he objected to, just hedged.
    for (const key of [
      "ukProperty",
      "foreign",
      "trusts",
      "residence",
    ] as const) {
      expect(SA100_TR2_HINTS[key], `"${key}" offers no way to ask`).toMatch(
        /ask us/i,
      );
    }
  });

  it("still names what capital gains actually covers", () => {
    // Softening the exclusion must not cost the hint its content. He kept the
    // examples that tell a subbie what the question is FOR, and only removed the
    // categorical statement about what it is not.
    expect(SA100_TR2_HINTS.capitalGains).toMatch(
      /second property|shares|land/i,
    );
  });

  it("still names the FIG regime on the residence question", () => {
    // The heading is "Residence and foreign income and gains (FIG) regime etc",
    // and his replacement widened the hint to cover arriving in the UK and FIG
    // eligibility rather than reducing it to where they lived.
    expect(SA100_TR2_HINTS.residence).toMatch(/fig/i);
  });
});
