/**
 * The TR2 hints and their sign-off gate.
 *
 * The load-bearing test is the first one: while `TR2_HINTS_SIGNED_OFF` is false
 * NOTHING renders, so unreviewed wording cannot reach a subbie who is about to
 * sign a return. Everything else here guards the drafting rules stated in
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
  it("shows NOTHING until Aaron has reviewed the wording", () => {
    // Default-closed, like every other unsigned regulated string in config/. If
    // this ever fails, either the gate was opened (record his words in the file's
    // header) or someone bypassed `tr2HintFor` and read the map directly.
    expect(TR2_HINTS_SIGNED_OFF).toBe(false);
    for (const { key } of SA100_TR2_QUESTIONS) {
      expect(tr2HintFor(key)).toBeNull();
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
    expect(SA100_TR2_HINTS.employment).toMatch(/cis/i);
    expect(SA100_TR2_HINTS.employment).toMatch(/p60|p45|payslip/i);
  });

  it("keeps the van and tools OUT of the capital-gains question", () => {
    // Under Aaron's cash basis (7 Aug 2026) plant and machinery are expensed in
    // the year paid and their sale proceeds are TRADING income, not a capital
    // gain. A subbie who read "sold something that went up in value" and thought
    // of their van would answer Yes and be blocked from a return they can have.
    expect(SA100_TR2_HINTS.capitalGains).toMatch(/van|tools/i);
  });

  it("gives a test a subbie can actually apply for trusts and residence", () => {
    // The two headings that mean nothing to a groundworker ("Trusts etc",
    // "…(FIG) regime etc"). Each hint must end in something checkable rather than
    // a definition, or it has not done the one job it exists for.
    expect(SA100_TR2_HINTS.trusts).toMatch(/beneficiary/i);
    expect(SA100_TR2_HINTS.residence).toMatch(/lived and worked in the uk/i);
  });
});
