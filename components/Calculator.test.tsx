// @vitest-environment jsdom

/**
 * Tests for the calculator's resume behaviour.
 *
 * The regressions that matter here are all silent. A step token with nothing
 * behind it renders an empty card rather than an error. A restore that re-fires
 * analytics inflates the funnel by one conversion per refresh, invisibly. And a
 * restore that lands inside PrepareReturnForm asserts four declarations the
 * subbie never made, on a form that renders perfectly.
 *
 * NOT covered (stated so the gap isn't mistaken for coverage): the visual
 * one-frame flash of the input screen before a restore lands (by design — see the
 * spec, §5), and real browser Back-button wiring (see use-step-url.test.tsx).
 */

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import "../test/dom-stubs";
import { Calculator } from "@/components/Calculator";
import { SCOTTISH_RATES_SIGNED_OFF } from "@/config/tax-rates";
import { getTradeById, type Trade } from "@/config/trades";
import { setTracker, type TrackEvent } from "@/lib/analytics/track";
import { RESUME_STORAGE_KEY, type ResumeState } from "@/lib/calculator/resume";
import { CookieConsentProvider } from "@/lib/consent/context";

// Declared type is Trade (not Trade | undefined) so the narrowing survives
// capture by the closures below — TS reverts to a const's DECLARED type across
// a function boundary, not the flow-narrowed type at the point of this check.
const maybeTrade = getTradeById("plumber");
if (!maybeTrade) throw new Error("fixture trade missing from config/trades.ts");
const trade: Trade = maybeTrade;

const events: TrackEvent[] = [];

function stored(overrides: Partial<ResumeState> = {}): ResumeState {
  return {
    v: 1,
    slug: trade.slug,
    figures: {
      total: "42,000",
      cis: "8,400",
      materials: "",
      expenses: "3,500",
      assetPurchases: "",
      assetDisposals: "",
    },
    taxYear: "2025/26",
    showAdvanced: false,
    captured: false,
    ...overrides,
  };
}

function seed(state: ResumeState) {
  window.sessionStorage.setItem(RESUME_STORAGE_KEY, JSON.stringify(state));
}

/** Mount at a URL, flushing the mount effects that perform the restore. */
async function mountAt(url: string, paperPostEnabled = false) {
  window.history.replaceState(null, "", url);
  await act(async () => {
    render(
      <CookieConsentProvider>
        <Calculator
          trade={trade}
          expenseRate={0.25}
          paperPostEnabled={paperPostEnabled}
        />
      </CookieConsentProvider>,
    );
  });
}

function currentUrl(): string {
  return `${window.location.pathname}${window.location.search}`;
}

beforeEach(() => {
  events.length = 0;
  setTracker({
    track: (event) => {
      events.push(event);
    },
  });
  window.sessionStorage.clear();
});

afterEach(() => {
  cleanup();
});

describe("Calculator resume", () => {
  it("shows the input step on a clean URL", async () => {
    await mountAt(`/${trade.slug}`);
    expect(screen.getByText("Your CIS refund estimate")).toBeDefined();
  });

  it("persists exactly the six money fields to sessionStorage on submit", async () => {
    // The regression this guards: onCalculate must pass an explicit six-field
    // literal to setSubmitted, never the raw form `values` — a variable is exempt
    // from excess-property checking, so a future non-money field added to
    // inputSchema would otherwise ride along into sessionStorage unnoticed (PII
    // risk, and a corrupt payload that fails resumeStateSchema on the next read).
    await mountAt(`/${trade.slug}`);
    fireEvent.change(screen.getByPlaceholderText("e.g. 42,000"), {
      target: { value: "42,000" },
    });
    await act(async () => {
      fireEvent.click(screen.getByText("See my estimate →"));
    });

    const raw = window.sessionStorage.getItem(RESUME_STORAGE_KEY);
    expect(raw).not.toBeNull();
    const written = JSON.parse(raw as string) as ResumeState;
    expect(Object.keys(written.figures).sort()).toEqual(
      [
        "assetDisposals",
        "assetPurchases",
        "cis",
        "expenses",
        "materials",
        "total",
      ].sort(),
    );
  });

  it("falls back to the input step when a step token has nothing behind it", async () => {
    // The regression this exists for: rendering `result` with no estimate shows an
    // empty card, which is strictly worse than starting over.
    await mountAt(`/${trade.slug}?step=result`);
    expect(screen.getByText("Your CIS refund estimate")).toBeDefined();
    expect(currentUrl()).toBe(`/${trade.slug}`);
  });

  it("resumes the result step with the stored figures", async () => {
    seed(stored());
    await mountAt(`/${trade.slug}?step=result`);
    expect(screen.getByText("You could be owed around")).toBeDefined();
    // The income the estimate was built from, proving the figures came back.
    expect(screen.getByText("£42,000")).toBeDefined();
  });

  it("resumes the VAT gate for a total at the threshold", async () => {
    seed(stored({ figures: { ...stored().figures, total: "120000" } }));
    await mountAt(`/${trade.slug}?step=vat`);
    expect(screen.getByText("This one needs a human")).toBeDefined();
  });

  // The region gate, driven through the STORED region rather than the Base UI select:
  // seeding it exercises the same onCalculate path a click would, without depending on
  // portal/popup behaviour in jsdom. Every expectation tracks SCOTTISH_RATES_SIGNED_OFF
  // so re-opening Scotland flips these rather than breaking them.
  describe("the region gate", () => {
    /** The gate's headline, matched loosely because the copy uses a curly apostrophe. */
    const GATE_HEADLINE = /We can.t do Scotland yet/;

    it("blocks the calculation and records the refusal", async () => {
      seed(stored({ region: "scotland" }));
      await mountAt(`/${trade.slug}`);
      fireEvent.change(screen.getByPlaceholderText("e.g. 42,000"), {
        target: { value: "42,000" },
      });
      await act(async () => {
        fireEvent.click(screen.getByText("See my estimate →"));
      });

      if (SCOTTISH_RATES_SIGNED_OFF) {
        expect(screen.getByText("You could be owed around")).toBeDefined();
        expect(events).toContain("calc_done");
        return;
      }

      expect(screen.getByText(GATE_HEADLINE)).toBeDefined();
      // The gate fires its own event precisely BECAUSE this subbie never reaches
      // calc_done — without it, refused demand for a declined market is invisible.
      expect(events).toContain("calc_region_gate");
      // And the estimate must not also be reported: no engine figure was shown.
      expect(events).not.toContain("calc_done");
    });

    it("resumes the gate after a reload", async () => {
      seed(stored({ region: "scotland" }));
      await mountAt(`/${trade.slug}?step=region`);
      if (SCOTTISH_RATES_SIGNED_OFF) return;
      expect(screen.getByText(GATE_HEADLINE)).toBeDefined();
      // A restore is not a new calculation.
      expect(events).toEqual([]);
    });

    it("drops a stale region token once the region is supported again", async () => {
      // The subbie switched their main home back to rest-of-UK. The gate screen must
      // not survive that in the URL, or they are told we cannot help someone we can.
      seed(stored({ region: "rest_of_uk" }));
      await mountAt(`/${trade.slug}?step=region`);
      expect(screen.queryByText(GATE_HEADLINE)).toBe(null);
      expect(currentUrl()).toBe(`/${trade.slug}`);
    });
  });

  it("lands on the declaration gate, never inside the PII form", async () => {
    seed(stored({ captured: true, leadId: "lead-1" }));
    await mountAt(`/${trade.slug}?step=prepare_return`, true);
    expect(screen.getByText("Before we prepare your return")).toBeDefined();
    expect(currentUrl()).toBe(`/${trade.slug}?step=declaration`);
  });

  it("fires no analytics on any restore", async () => {
    // One refresh must not read as another completed calculation.
    seed(stored({ captured: true, leadId: "lead-1" }));
    await mountAt(`/${trade.slug}?step=file_help`);
    // Proves the restore actually reached the screen whose file_help_opened /
    // hmrc_box_guide_opened / prepared_return_opened events this test polices —
    // without this, a clamp that floored the token (or a failed storage read)
    // would still pass with an empty `events` array for the wrong reason.
    expect(screen.getByText("We'll help you file it")).toBeDefined();
    expect(events).toEqual([]);
  });

  it("fires no analytics when a restore is clamped away", async () => {
    await mountAt(`/${trade.slug}?step=result`);
    expect(events).toEqual([]);
  });
});
