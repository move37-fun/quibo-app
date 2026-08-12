// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppliedAnswers } from "@/lib/live-questions/apply";
import type { ConfirmedClaim, Question } from "@/lib/live-questions/types";
import type { RecomputeResult } from "@/lib/recompute/types";
import { AuthorisationSummary } from "./AuthorisationSummary";

// This repo's vitest config does not enable `globals`, so testing-library's
// auto-cleanup never registers on its own.
afterEach(cleanup);

function claim(claimablePence: number): ConfirmedClaim {
  return {
    proposal: {
      group: {
        merchantKey: "screwfix",
        exampleDescription: "SCREWFIX DIRECT",
        totalPence: claimablePence,
        lines: [
          {
            date: "2025-06-01",
            description: "SCREWFIX DIRECT",
            moneyOutPence: claimablePence,
          },
        ],
      },
    } as unknown as ConfirmedClaim["proposal"],
    category: "materials",
    claimablePence,
    evidence: "document",
  };
}

function result(over: Partial<RecomputeResult> = {}): RecomputeResult {
  return {
    status: "final",
    outstandingCount: 0,
    expenses: {
      confirmedClaimsPence: 500_000,
      missingVehiclePence: 0,
      mileagePence: null,
      useOfHomePence: null,
      totalPence: 500_000,
      withheld: [],
    },
    boxes: {
      box9: 30_000,
      box20: 5_000,
      box21: 25_000,
      box28: 25_000,
      box31: 25_000,
      box38: 6_000,
    },
    taxDuePence: 323_180,
    overpaidPence: 276_820,
    ...over,
  };
}

const applied: AppliedAnswers = {
  confirmed: [claim(500_000)],
  excluded: [],
  outstanding: [],
};

describe("AuthorisationSummary", () => {
  it("shows the box 20 total", () => {
    const { container } = render(
      <AuthorisationSummary
        result={result()}
        applied={applied}
        flags={[]}
        onAuthorise={vi.fn()}
      />,
    );
    // Queried by slot, not by text: the single claim behind this total is also
    // £5,000, so a bare getByText would match two elements — and would keep
    // matching for the wrong reason if the header ever stopped rendering.
    expect(
      container.querySelector('[data-slot="box20-total"]')?.textContent,
    ).toBe("£5,000.00");
  });

  it("drills from the total to each payment WITH its classification", () => {
    render(
      <AuthorisationSummary
        result={result()}
        applied={applied}
        flags={[]}
        onAuthorise={vi.fn()}
      />,
    );
    // The payments sit behind GroupLines' disclosure, so open it first — that
    // IS the drill-down Aaron requires, and asserting without opening would
    // prove nothing about whether it can be reached.
    fireEvent.click(screen.getByText(/1 payment/i));

    // The classification is on the line, not merely implied by a surrounding
    // question — on this screen there is no surrounding question.
    expect(screen.getByText("Materials")).toBeTruthy();
  });

  it("shows what was excluded and why", () => {
    const withExcluded: AppliedAnswers = {
      ...applied,
      excluded: [
        {
          group: {
            merchantKey: "greggs",
            exampleDescription: "GREGGS",
            totalPence: 400,
            lines: [],
          },
          reason: "The customer said this is not a business cost.",
        } as unknown as AppliedAnswers["excluded"][number],
      ],
    };
    render(
      <AuthorisationSummary
        result={result()}
        applied={withExcluded}
        flags={[]}
        onAuthorise={vi.fn()}
      />,
    );
    expect(
      screen.getByText("The customer said this is not a business cost."),
    ).toBeTruthy();
  });

  it("REFUSES authorisation while the result is provisional", () => {
    render(
      <AuthorisationSummary
        result={result({ status: "provisional", outstandingCount: 2 })}
        applied={{ ...applied, outstanding: [{} as Question, {} as Question] }}
        flags={[]}
        onAuthorise={vi.fn()}
      />,
    );
    // Not merely labelled — the control is ABSENT. A provisional total is a
    // silent under-claim, and it reconciles against everything on the page, so
    // a disabled button (which invites a workaround) is not enough.
    expect(screen.queryByRole("button", { name: /authorise/i })).toBeNull();
    expect(screen.getByText(/2 questions/i)).toBeTruthy();
  });

  it("offers authorisation once the result is final", () => {
    render(
      <AuthorisationSummary
        result={result()}
        applied={applied}
        flags={[]}
        onAuthorise={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: /authorise/i })).toBeTruthy();
  });

  it("names a withheld component instead of silently omitting it", () => {
    render(
      <AuthorisationSummary
        result={result({
          expenses: {
            confirmedClaimsPence: 500_000,
            missingVehiclePence: 0,
            mileagePence: null,
            useOfHomePence: null,
            totalPence: 500_000,
            withheld: ["mileage_rates_not_signed_off"],
          },
        })}
        applied={applied}
        flags={[]}
        onAuthorise={vi.fn()}
      />,
    );
    expect(screen.getByText(/mileage/i)).toBeTruthy();
  });

  it("shows a second-check flag when one is passed", () => {
    render(
      <AuthorisationSummary
        result={result()}
        applied={applied}
        flags={[
          {
            code: "expense_ratio_high",
            message: "Your expenses are high compared with what you were paid.",
            merchantKey: null,
          },
        ]}
        onAuthorise={vi.fn()}
      />,
    );
    expect(
      screen.getByText(/expenses are high compared with what you were paid/i),
    ).toBeTruthy();
  });

  it("REFUSES authorisation while a second-check flag stands", () => {
    render(
      <AuthorisationSummary
        result={result()}
        applied={applied}
        flags={[
          {
            code: "expense_ratio_high",
            message: "Your expenses are high compared with what you were paid.",
            merchantKey: null,
          },
        ]}
        onAuthorise={vi.fn()}
      />,
    );
    // A flag BLOCKS rather than annotates — the whole point of a second check
    // is that it gates something. Absent, not disabled, for the same reason as
    // the provisional case above.
    expect(screen.queryByRole("button", { name: /authorise/i })).toBeNull();
    expect(screen.getByText(/check the points above/i)).toBeTruthy();
  });

  it("replaces the control with a confirmation once authorised", () => {
    render(
      <AuthorisationSummary
        result={result()}
        applied={applied}
        flags={[]}
        authorised
        onAuthorise={vi.fn()}
      />,
    );
    // Terminal state wins over every other branch: even handed a live
    // onAuthorise, an already-authorised figure must not offer the act again.
    expect(screen.queryByRole("button", { name: /authorise/i })).toBeNull();
    expect(screen.getByText(/you've authorised this figure/i)).toBeTruthy();
  });
});
