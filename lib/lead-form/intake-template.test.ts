import { describe, expect, it } from "vitest";

import { VAT_REGISTRATION_THRESHOLD } from "@/config/tax-rates";
import type { EstimateOutcome } from "@/lib/calculator/resume";
import { declaredEstimateFrom } from "@/lib/estimate/declared-estimate";
import { formatGBP } from "@/lib/format";
import { intakeTemplateFor } from "@/lib/lead-form/intake-template";

const ESTIMATE_SID = "HXestimate0000000000000000000000";
const FALLBACK_SID = "HXfallback0000000000000000000000";

const ctx = {
  firstName: "Dave",
  link: "https://quibo.co.uk/estimate/6f1c0f1e-0000-4000-8000-000000000000",
  estimateSid: ESTIMATE_SID,
  fallbackSid: FALLBACK_SID,
};

/** A real outcome from the engine — never a hand-built RefundEstimate. */
const withRange = declaredEstimateFrom("3000");
if (withRange.kind !== "estimate") throw new Error("fixture must estimate");

/**
 * WHAT IS UNDER TEST: which template a lead-form send picks, and nothing else.
 *
 * The arithmetic behind the range belongs to declaredEstimateFrom (covered in
 * lib/estimate/declared-estimate.test.ts) and is deliberately not re-asserted here —
 * these tests take a real outcome from that function and check only the routing.
 *
 * THE SAFETY PROPERTY THIS FILE EXISTS FOR: Twilio substitutes a variable's SAMPLE
 * when the variable is undefined at send time, so a template carrying an amount
 * placeholder with no amount to put in it would send the sample figure
 * ("£2,000 – £3,000") to a subbie we never calculated anything for. Every non-range
 * outcome must therefore route to the figure-free template rather than to the
 * estimate one with a blank.
 */
describe("intakeTemplateFor", () => {
  it("sends the estimate template, with the range, when the figures produce one", () => {
    const choice = intakeTemplateFor(withRange, ctx);

    expect(choice?.contentSid).toBe(ESTIMATE_SID);
    expect(choice?.variables).toEqual({
      "1": "Dave",
      "2": `${formatGBP(withRange.estimate.low)} – ${formatGBP(withRange.estimate.high)}`,
      "3": ctx.link,
    });
  });

  it("formats the amount as the estimate page renders it — low to high, never central", () => {
    // The subbie reads this range in WhatsApp and then lands on /estimate/[token],
    // which renders `formatGBP(low) – formatGBP(high)` from the SAME declared figure.
    // Quoting `central` here would show them two different numbers a tap apart.
    const amount = intakeTemplateFor(withRange, ctx)?.variables["2"];

    expect(amount).toContain(formatGBP(withRange.estimate.low));
    expect(amount).toContain(formatGBP(withRange.estimate.high));
    expect(amount).not.toContain(formatGBP(withRange.estimate.central));
  });

  it("falls back to the figure-free template when the maths says no refund is due", () => {
    // `kind` is still "estimate" here — noRefundDue lives INSIDE it, which is exactly
    // why the branch cannot test `kind` alone. The page says "no refund showing"; the
    // message must not say "you are owed".
    const noRefund: EstimateOutcome = {
      kind: "estimate",
      estimate: { ...withRange.estimate, noRefundDue: true },
    };

    const choice = intakeTemplateFor(noRefund, ctx);

    expect(choice?.contentSid).toBe(FALLBACK_SID);
    expect(choice?.variables).toEqual({ "1": "Dave", "2": ctx.link });
  });

  it("falls back for a VAT-gated lead, who is out of scope for a self-serve figure", () => {
    // Reachable, not theoretical: £6,000/month declared IS the £90k threshold, so an
    // honest answer from a gang leader lands here. They keep today's message, and the
    // page they land on shows the VAT gate and offers a human.
    expect((6000 * 12) / 0.8).toBe(VAT_REGISTRATION_THRESHOLD);

    const choice = intakeTemplateFor(declaredEstimateFrom("6000"), ctx);

    expect(choice?.contentSid).toBe(FALLBACK_SID);
    expect(choice?.variables).toEqual({ "1": "Dave", "2": ctx.link });
  });

  it("falls back for a region with no signed-off bands", () => {
    // Unreachable while the lead form asks no region question, and handled anyway —
    // lib/estimate/declared-estimate.ts asks callers to render every outcome the union
    // carries, so the day a region question returns is not the day to discover this
    // branch was dropped on the floor.
    const choice = intakeTemplateFor(
      { kind: "region", region: "scotland" },
      ctx,
    );

    expect(choice?.contentSid).toBe(FALLBACK_SID);
  });

  it("falls back when the form never asked for a figure", () => {
    for (const raw of ["", "not a number", "0", "-500"]) {
      const choice = intakeTemplateFor(declaredEstimateFrom(raw), ctx);
      expect(choice?.contentSid).toBe(FALLBACK_SID);
      expect(choice?.variables).toEqual({ "1": "Dave", "2": ctx.link });
    }
  });

  it("falls back when the estimate template is not configured, range or no range", () => {
    // THE DARK-SHIP GUARANTEE. An unset LEAD_FORM_ESTIMATE_TEMPLATE_SID must leave
    // every lead on exactly today's behaviour, so this can merge before Meta approves
    // either wording and before anyone picks between them.
    const choice = intakeTemplateFor(withRange, {
      ...ctx,
      estimateSid: undefined,
    });

    expect(choice?.contentSid).toBe(FALLBACK_SID);
    expect(choice?.variables).toEqual({ "1": "Dave", "2": ctx.link });
  });

  it("returns null when no template at all is configured", () => {
    // The caller reports this as messageSent: false and keeps the lead and the link —
    // losing a captured lead over an unconfigured template would be far worse.
    const choice = intakeTemplateFor(withRange, {
      ...ctx,
      estimateSid: undefined,
      fallbackSid: undefined,
    });

    expect(choice).toBeNull();
  });

  it("never hands Twilio an amount placeholder it cannot fill", () => {
    // The guard behind the whole file: whenever the estimate template is chosen its
    // {{2}} is a real, non-empty amount; whenever the fallback is chosen there is no
    // {{3}} and {{2}} is the link. No shape in between can reach Twilio.
    const outcomes: EstimateOutcome[] = [
      withRange,
      {
        kind: "estimate",
        estimate: { ...withRange.estimate, noRefundDue: true },
      },
      { kind: "vat" },
      { kind: "region", region: "scotland" },
      { kind: "none" },
    ];

    for (const outcome of outcomes) {
      const choice = intakeTemplateFor(outcome, ctx);
      if (choice?.contentSid === ESTIMATE_SID) {
        expect(choice.variables["2"]).toMatch(/£/);
        expect(choice.variables["3"]).toBe(ctx.link);
      } else {
        expect(choice?.variables["2"]).toBe(ctx.link);
        expect(choice?.variables["3"]).toBeUndefined();
      }
    }
  });
});
