// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LedgerRow } from "@/lib/dispositions/ledger";
import type { AppliedAnswers } from "@/lib/live-questions/apply";
import type { ConfirmedClaim, Question } from "@/lib/live-questions/types";
import type { RecomputeResult } from "@/lib/recompute/types";
import { chooseSelectOption } from "@/test/select-option";
import { AuthorizationSummary } from "./AuthorizationSummary";

// This repo's vitest config does not enable `globals`, so testing-library's
// auto-cleanup never registers on its own.
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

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
    // The unreduced case: this claim IS the sum of its lines, so the screen has
    // nothing to explain about it.
    basis: null,
  };
}

function claimFor({
  merchantKey,
  description,
  category,
  amounts,
}: {
  merchantKey: string;
  description: string;
  category: ConfirmedClaim["category"];
  amounts: readonly number[];
}): ConfirmedClaim {
  const claimablePence = amounts.reduce((sum, amount) => sum + amount, 0);
  return {
    proposal: {
      group: {
        merchantKey,
        exampleDescription: description,
        totalPence: claimablePence,
        lines: amounts.map((moneyOutPence, index) => ({
          date: `2025-06-${String(index + 1).padStart(2, "0")}`,
          description,
          moneyOutPence,
        })),
      },
    } as unknown as ConfirmedClaim["proposal"],
    category,
    claimablePence,
    evidence: "document",
    basis: null,
  };
}

function ledgerRow(over: Partial<LedgerRow> = {}): LedgerRow {
  return {
    lineKey: "line-1",
    merchantKey: "screwfix",
    date: "2025-06-01",
    description: "SCREWFIX DIRECT",
    amountPence: 10_000,
    category: "materials",
    workUsePercent: 100,
    source: "bulk",
    sourceFileIndex: null,
    notEditableReason: null,
    ...over,
  };
}

/**
 * THE GROUP THAT EXPOSED THE BUG on staging, 14 Aug 2026 — 12 direct debits of
 * £32.50 (£390.00 gross) claimed at £78.00 because the customer answered "80%
 * personal". The header was right and the lines were right; nothing on the
 * screen connected them.
 *
 * `over` exists so the cash variants can reuse the 12-line group rather than
 * restate it — what changes between those cases is the basis, not the lines.
 */
function apportionedClaim(over: Partial<ConfirmedClaim> = {}): ConfirmedClaim {
  return {
    proposal: {
      group: {
        merchantKey: "ee mobile dd",
        exampleDescription: "EE MOBILE DD",
        totalPence: 39_000,
        lines: Array.from({ length: 12 }, (_, i) => ({
          date: `2025-${String(i + 1).padStart(2, "0")}-01`,
          description: "EE MOBILE DD",
          moneyOutPence: 3_250,
        })),
      },
    } as unknown as ConfirmedClaim["proposal"],
    category: "phone_and_internet",
    claimablePence: 7_800,
    evidence: "document",
    basis: {
      grossPence: 39_000,
      declaredSpentPence: null,
      // PRIVATE use, as stored. The screen must render 20% business.
      privateUsePercent: 80,
    },
    ...over,
  };
}

function result(over: Partial<RecomputeResult> = {}): RecomputeResult {
  return {
    status: "final",
    outstandingCount: 0,
    withheldDisposalReason: null,
    expenses: {
      confirmedClaimsPence: 500_000,
      manualCostsPence: 0,
      manualCosts: [],
      missingVehiclePence: 0,
      mileagePence: null,
      useOfHomePence: null,
      totalPence: 500_000,
      withheld: [],
    },
    boxes: {
      box9: 30_000,
      box10: null,
      box20: 5_000,
      box21: 25_000,
      box25: null,
      box24_1: null,
      box28: 25_000,
      box31: 25_000,
      box38: 6_000,
    },
    taxDuePence: 323_180,
    overpaidPence: 276_820,
    withheldDisposalPence: null,
    declaredCisMaterialsPence: null,
    capitalAllowancePence: 0,
    capitalAllowances: [],
    ...over,
  };
}

const applied: AppliedAnswers = {
  confirmed: [claim(500_000)],
  excluded: [],
  outstanding: [],
  // No group is line-editable in these fixtures: none of them exercises the
  // ledger, and an empty set declines every per-line control (fail-closed).
  lineEditableMerchantKeys: new Set<string>(),
  groupWorkShareByMerchantKey: new Map(),
};

describe("AuthorizationSummary", () => {
  it("explains saved added costs inside the authorised box 20 itemisation", () => {
    const current = result();
    const item = {
      id: "8144c76d-b41b-4494-8142-61891d95ef3f",
      label: "Public liability insurance",
      group: "professional_fees",
      category: "professional_fees",
      month: "2025-09",
      workPence: 12_000,
    } as const;
    render(
      <AuthorizationSummary
        result={result({
          expenses: {
            ...current.expenses,
            manualCostsPence: 12_000,
            manualCosts: [item],
            totalPence: 512_000,
          },
          boxes: { ...current.boxes, box20: 5_120 },
        })}
        applied={applied}
        flags={[]}
        onAuthorize={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Added by you/ }));
    expect(screen.getByText("Public liability insurance")).toBeTruthy();
    expect(screen.getByText(/September 2025/)).toBeTruthy();
    expect(screen.getByText(/you told us/i)).toBeTruthy();
  });
  it("shows the box 20 total", () => {
    const { container } = render(
      <AuthorizationSummary
        result={result()}
        applied={applied}
        flags={[]}
        onAuthorize={vi.fn()}
      />,
    );
    // Queried by slot, not by text: the single claim behind this total is also
    // £5,000, so a bare getByText would match two elements — and would keep
    // matching for the wrong reason if the header ever stopped rendering.
    expect(
      container.querySelector('[data-slot="box20-total"]')?.textContent,
    ).toBe("£5,000.00");
  });

  it("leads with the refund, and keeps the expenses total above its itemisation", () => {
    const { container } = render(
      <AuthorizationSummary
        result={result()}
        applied={applied}
        flags={[]}
        onAuthorize={vi.fn()}
      />,
    );
    // Rich's page 7 leads with the amount to reclaim. Before 9 Sep 2026 this figure
    // was rendered NOWHERE: it was persisted and it sized the fee band, so a subbie
    // authorised their expenses total while the amount they would actually get back
    // — and the reason they were in one fee band rather than the other — stayed
    // invisible to them.
    expect(
      container.querySelector('[data-slot="reclaim-total"]')?.textContent,
    ).toBe("£2,768.20");
    // Aaron made the itemisation a CORRECTNESS requirement, so demoting the heading
    // must not cost the total: it and every line feeding it stay on screen.
    expect(
      container.querySelector('[data-slot="box20-total"]')?.textContent,
    ).toBe("£5,000.00");
  });

  it("does not call it a refund when there is none", () => {
    const { container } = render(
      <AuthorizationSummary
        result={result({ overpaidPence: 0 })}
        applied={applied}
        flags={[]}
        onAuthorize={vi.fn()}
      />,
    );
    expect(container.querySelector('[data-slot="reclaim-none"]')).toBeTruthy();
    expect(container.querySelector('[data-slot="reclaim-total"]')).toBeNull();
    // Nobody owes £0. Zero is its own case precisely so it cannot read as a debt.
    expect(container.querySelector('[data-slot="reclaim-owed"]')).toBeNull();
  });

  it("says what they may owe when the tax due exceeds the CIS deducted", () => {
    const { container } = render(
      <AuthorizationSummary
        result={result({ overpaidPence: -12_345 })}
        applied={applied}
        flags={[]}
        onAuthorize={vi.fn()}
        savedFeePence={4900}
      />,
    );
    // A POSITIVE magnitude under an "owe" heading — never "-£123.45" sitting under
    // "you're due back", which is the rendering the sign branch exists to prevent.
    expect(
      container.querySelector('[data-slot="reclaim-owed"]')?.textContent,
    ).toBe("£123.45");
    expect(container.querySelector('[data-slot="reclaim-total"]')).toBeNull();
    // No refund means no completed form to unlock — and /api/prepared-return refuses
    // a net loss — so no fee and no pay action, even though a mandate exists.
    expect(container.querySelector('[data-slot="pay-to-see-form"]')).toBeNull();
  });

  it("offers the priced action only when a saved fee is passed", () => {
    const { container, unmount } = render(
      <AuthorizationSummary
        result={result()}
        applied={applied}
        flags={[]}
        onAuthorize={vi.fn()}
      />,
    );
    // No fee ⇒ the button exactly as it was. This is the rendering an unpriced
    // cohort must get (NULL, internal, legacy-free), and the reason the prop is
    // optional: the change is inert until a caller supplies it.
    expect(container.querySelector('[data-slot="pay-to-see-form"]')).toBeNull();
    expect(
      screen.getByRole("button", { name: "Authorise this figure" }),
    ).toBeTruthy();
    unmount();

    const { container: priced } = render(
      <AuthorizationSummary
        result={result()}
        applied={applied}
        flags={[]}
        onAuthorize={vi.fn()}
        savedFeePence={4900}
      />,
    );
    expect(priced.querySelector('[data-slot="pay-to-see-form"]')).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /pay £49\.00 and see my form/i }),
    ).toBeTruthy();
  });

  it("shows the STORED fee, never a band re-derived from config", () => {
    // £12.34 is NEITHER £49 nor £99 — that is the whole point of the figure chosen.
    // The fee is resolved and persisted when the mandate is created, and
    // `chargeFilingFee` bills that stored value; `app/api/dashboard/authorize` says
    // why in its own comment. Swap this for a fresh `feeToChargePence` or
    // `bandedFeePence` lookup and a claim that moved since the mandate was saved
    // quotes the customer a price they never authorised — so this test fails instead.
    const { container } = render(
      <AuthorizationSummary
        result={result()}
        applied={applied}
        flags={[]}
        onAuthorize={vi.fn()}
        savedFeePence={1234}
      />,
    );
    expect(
      container.querySelector('[data-slot="filing-fee"]')?.textContent,
    ).toBe("£12.34");
  });

  it("shows a read-only Form recap with an explicit pay-to-download action", () => {
    render(
      <AuthorizationSummary
        result={result()}
        applied={applied}
        flags={[]}
        onAuthorize={vi.fn()}
        savedFeePence={4900}
        payToDownload
        ledgerRows={[ledgerRow({ amountPence: 500_000 })]}
        reviewHref="/upload/token/questions#expense-review"
      />,
    );

    expect(
      screen.getByRole("button", {
        name: "Pay £49.00 and download my return",
      }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /materials/i }));
    expect(screen.getByText("SCREWFIX DIRECT")).toBeTruthy();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("button", { name: /set all/i })).toBeNull();
    expect(
      screen
        .getByRole("link", { name: "Edit answers and expenses in Questions" })
        .getAttribute("href"),
    ).toBe("/upload/token/questions#expense-review");
  });

  it("drills from the total to each payment WITH its classification", () => {
    render(
      <AuthorizationSummary
        result={result()}
        applied={applied}
        flags={[]}
        onAuthorize={vi.fn()}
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

  it("groups confirmed payments by category and opens the ledger filtered to that category", () => {
    const categoryApplied: AppliedAnswers = {
      ...applied,
      confirmed: [
        claimFor({
          merchantKey: "screwfix",
          description: "SCREWFIX",
          category: "materials",
          amounts: [10_000, 20_000],
        }),
        claimFor({
          merchantKey: "wickes",
          description: "WICKES",
          category: "materials",
          amounts: [5_000],
        }),
        claimFor({
          merchantKey: "shell",
          description: "SHELL",
          category: "motor_and_fuel",
          amounts: [7_500],
        }),
      ],
      excluded: [
        {
          group: {
            merchantKey: "declined-materials",
            exampleDescription: "DECLINED MATERIALS",
            totalPence: 9_000,
            lines: [
              {
                date: "2025-06-09",
                description: "DECLINED MATERIALS",
                moneyOutPence: 9_000,
              },
            ],
          },
          reason: "Not a business cost.",
        },
      ],
    };
    const rows = [
      ledgerRow(),
      ledgerRow({
        lineKey: "line-materials-2",
        merchantKey: "screwfix",
        description: "SCREWFIX DIRECT 2",
        amountPence: 20_000,
      }),
      ledgerRow({
        lineKey: "line-materials-3",
        merchantKey: "wickes",
        description: "WICKES",
        amountPence: 5_000,
      }),
      ledgerRow({
        lineKey: "line-2",
        merchantKey: "shell",
        description: "SHELL",
        amountPence: 7_500,
        category: "motor_and_fuel",
      }),
      ledgerRow({
        lineKey: "line-declined-materials",
        merchantKey: "declined-materials",
        description: "DECLINED MATERIALS",
        amountPence: 9_000,
        category: "materials",
        source: "bulk",
      }),
    ];

    const { container } = render(
      <AuthorizationSummary
        result={result()}
        applied={categoryApplied}
        flags={[]}
        ledgerRows={rows}
        ledgerOwnership={{ kind: "session", leadId: "lead-1" }}
      />,
    );

    const summaries = container.querySelectorAll(
      '[data-slot="category-summary"]',
    );
    expect(summaries).toHaveLength(2);
    expect(summaries[0]?.textContent).toContain("Materials");
    expect(summaries[0]?.textContent).toContain("£350.00");
    expect(summaries[0]?.textContent).toContain("3 payments");

    fireEvent.click(screen.getByRole("button", { name: /materials/i }));
    expect(screen.getByText("SCREWFIX DIRECT")).toBeTruthy();
    expect(screen.queryByText("SHELL")).toBeNull();
    expect(screen.queryByText("DECLINED MATERIALS")).toBeNull();
  });

  it("shows what was excluded and links read-only review to Questions", () => {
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
      <AuthorizationSummary
        result={result()}
        applied={withExcluded}
        flags={[]}
        onAuthorize={vi.fn()}
        reviewHref="/upload/token/questions"
      />,
    );
    expect(
      screen.getByRole("button", { name: /not claimed/i }).textContent,
    ).toContain("£4.00");
    fireEvent.click(screen.getByRole("button", { name: /not claimed/i }));
    expect(
      screen.getByText("The customer said this is not a business cost."),
    ).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: /edit answers and expenses in questions/i })
        .getAttribute("href"),
    ).toBe("/upload/token/questions");
    expect(screen.queryByRole("link", { name: /change any/i })).toBeNull();
  });

  it("counts a line-level exclusion without re-counting the claimed part of its merchant", () => {
    const mixedClaim = claimFor({
      merchantKey: "mixed",
      description: "MIXED MERCHANT",
      category: "materials",
      amounts: [1_000],
    });
    render(
      <AuthorizationSummary
        result={result()}
        applied={{ ...applied, confirmed: [mixedClaim], excluded: [] }}
        flags={[]}
        ledgerRows={[
          ledgerRow({
            lineKey: "mixed-claimed",
            merchantKey: "mixed",
            description: "MIXED WORK PAYMENT",
            amountPence: 1_000,
          }),
          ledgerRow({
            lineKey: "mixed-excluded",
            merchantKey: "mixed",
            description: "MIXED PERSONAL PAYMENT",
            amountPence: 400,
            category: null,
            workUsePercent: 0,
            source: "line",
          }),
        ]}
        ledgerOwnership={{ kind: "session", leadId: "lead-1" }}
      />,
    );

    const trigger = screen.getByRole("button", { name: /not claimed/i });
    expect(trigger.textContent).toContain("£4.00");
    expect(trigger.textContent).toContain("1 payment");
    fireEvent.click(trigger);
    expect(screen.getAllByText("MIXED PERSONAL PAYMENT")).toHaveLength(2);
    expect(screen.queryByText("MIXED WORK PAYMENT")).toBeNull();
    expect(
      screen.getByText(/marked these payments as not for the business/i),
    ).toBeTruthy();
  });

  it("withholds authorisation until a ledger correction has reached the server", async () => {
    vi.useFakeTimers();
    let finishSave: ((response: Response) => void) | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            finishSave = resolve;
          }),
      ),
    );
    render(
      <AuthorizationSummary
        result={result()}
        applied={applied}
        flags={[]}
        onAuthorize={vi.fn()}
        ledgerRows={[ledgerRow()]}
        ledgerOwnership={{ kind: "session", leadId: "lead-1" }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /materials/i }));
    // ⚠️ ONE GESTURE NOW, NOT THREE. The row's controls are always open
    // (22 Sep 2026), so changing the category IS the correction: there is no
    // "Change this" to reveal it and no "Save" to commit it.
    chooseSelectOption(
      screen.getByRole("combobox", { name: /^Select category for / }),
      "Other",
    );

    expect(screen.queryByRole("button", { name: /authorise/i })).toBeNull();
    expect(screen.getByText(/saving your changes/i)).toBeTruthy();
    await act(async () => vi.advanceTimersByTime(10_000));
    // The undo window has elapsed, but the POST is still in flight.
    expect(screen.queryByRole("button", { name: /authorise/i })).toBeNull();

    await act(async () => {
      finishSave?.(new Response(null, { status: 200 }));
      await Promise.resolve();
    });
    expect(screen.getByRole("button", { name: /authorise/i })).toBeTruthy();
  });

  it("shows a car capital allowance separately from total expenses", () => {
    const { container } = render(
      <AuthorizationSummary
        result={result({
          capitalAllowancePence: 90_000,
          capitalAllowances: [
            {
              vehicleId: "vehicle-1",
              kind: "allowed",
              allowancePence: 90_000,
              treatment: "main_pool",
            },
          ],
        })}
        applied={applied}
        flags={[]}
      />,
    );

    expect(
      container.querySelector('[data-slot="capital-allowance-total"]')
        ?.textContent,
    ).toBe("£900.00");
    expect(
      container.querySelector('[data-slot="box20-total"]')?.textContent,
    ).toBe("£5,000.00");
    expect(screen.getByText("Car capital allowance")).toBeTruthy();
  });

  it("REFUSES authorisation while the result is provisional", () => {
    render(
      <AuthorizationSummary
        result={result({ status: "provisional", outstandingCount: 2 })}
        applied={{ ...applied, outstanding: [{} as Question, {} as Question] }}
        flags={[]}
        onAuthorize={vi.fn()}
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
      <AuthorizationSummary
        result={result()}
        applied={applied}
        flags={[]}
        onAuthorize={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: /authorise/i })).toBeTruthy();
  });

  it("names a withheld component instead of silently omitting it", () => {
    render(
      <AuthorizationSummary
        result={result({
          expenses: {
            confirmedClaimsPence: 500_000,
            manualCostsPence: 0,
            manualCosts: [],
            missingVehiclePence: 0,
            mileagePence: null,
            useOfHomePence: null,
            totalPence: 500_000,
            withheld: ["mileage_rates_not_signed_off"],
          },
        })}
        applied={applied}
        flags={[]}
        onAuthorize={vi.fn()}
      />,
    );
    expect(screen.getByText(/mileage/i)).toBeTruthy();
  });

  // Aaron, 2026-08-13: "We should also make it clear we do not use that figure
  // as the cost, so they need to tell us the cost separately."
  it("says the declared CIS materials figure is NOT counted as a cost", () => {
    const { container } = render(
      <AuthorizationSummary
        result={result({ declaredCisMaterialsPence: 800_000 })}
        applied={applied}
        flags={[]}
        onAuthorize={vi.fn()}
      />,
    );
    const panel = container.querySelector(
      '[data-slot="declared-cis-materials"]',
    );
    expect(panel).toBeTruthy();
    expect(panel?.textContent).toContain("£8,000");
    // The load-bearing half: without this the paragraph merely restates a
    // figure, and a customer could still read it as materials we have claimed.
    expect(panel?.textContent).toMatch(/don.t treat it as a cost/i);
  });

  it("says NOTHING about materials when none were declared", () => {
    // Both the unasked case (null) and the honest zero. Telling someone whose
    // statements showed no materials that we have not counted their materials
    // is noise about a figure that never existed.
    for (const declaredCisMaterialsPence of [null, 0]) {
      const { container, unmount } = render(
        <AuthorizationSummary
          result={result({ declaredCisMaterialsPence })}
          applied={applied}
          flags={[]}
          onAuthorize={vi.fn()}
        />,
      );
      expect(
        container.querySelector('[data-slot="declared-cis-materials"]'),
      ).toBeNull();
      unmount();
    }
  });

  // Capital-allowance withheld reasons reach RecomputeResult but, before this
  // fix, nothing rendered them — a subbie who bought a car in an earlier year
  // got no figure, no explanation and no mention on the one screen whose job
  // is explaining the figure.
  it("names a car whose capital allowance is withheld because it wasn't bought this year", () => {
    render(
      <AuthorizationSummary
        result={result({
          capitalAllowances: [
            {
              vehicleId: "v1",
              kind: "withheld",
              reason: "capital_allowance_not_first_year",
            },
          ],
        })}
        applied={applied}
        flags={[]}
        onAuthorize={vi.fn()}
      />,
    );
    // Must not read as ineligible — it means a human needs to price it.
    expect(screen.getByText(/capital allowance/i)).toBeTruthy();
    expect(screen.queryByText(/can't claim/i)).toBeNull();
  });

  it("names a car whose capital allowance is outstanding pending CO2 or private-use answers", () => {
    render(
      <AuthorizationSummary
        result={result({
          capitalAllowances: [
            {
              vehicleId: "v1",
              kind: "withheld",
              reason: "capital_allowance_inputs_outstanding",
            },
          ],
        })}
        applied={applied}
        flags={[]}
        onAuthorize={vi.fn()}
      />,
    );
    expect(screen.getByText(/capital allowance/i)).toBeTruthy();
  });

  it("names a car whose capital allowance is withheld for an unsigned tax year", () => {
    render(
      <AuthorizationSummary
        result={result({
          capitalAllowances: [
            {
              vehicleId: "v1",
              kind: "withheld",
              reason: "capital_allowance_rates_not_signed_off",
            },
          ],
        })}
        applied={applied}
        flags={[]}
        onAuthorize={vi.fn()}
      />,
    );
    expect(screen.getByText(/capital allowance/i)).toBeTruthy();
  });

  it("shows nothing about capital allowances when there is no car at all", () => {
    const { container } = render(
      <AuthorizationSummary
        result={result({ capitalAllowances: [] })}
        applied={applied}
        flags={[]}
        onAuthorize={vi.fn()}
      />,
    );
    expect(
      container.querySelector('[data-slot="capital-allowance-withheld"]'),
    ).toBeNull();
  });

  it("shows a second-check flag when one is passed", () => {
    render(
      <AuthorizationSummary
        result={result()}
        applied={applied}
        flags={[
          {
            code: "expense_ratio_high",
            message: "Your expenses are high compared with what you were paid.",
            merchantKey: null,
          },
        ]}
        onAuthorize={vi.fn()}
      />,
    );
    expect(
      screen.getByText(/expenses are high compared with what you were paid/i),
    ).toBeTruthy();
  });

  it("REFUSES authorisation while a second-check flag stands", () => {
    render(
      <AuthorizationSummary
        result={result()}
        applied={applied}
        flags={[
          {
            code: "expense_ratio_high",
            message: "Your expenses are high compared with what you were paid.",
            merchantKey: null,
          },
        ]}
        onAuthorize={vi.fn()}
      />,
    );
    // A flag BLOCKS rather than annotates — a second check that gates nothing
    // is decorative. Absent, not disabled, for the same reason as the
    // provisional case above: a disabled button invites a workaround.
    expect(screen.queryByRole("button", { name: /authorise/i })).toBeNull();
    expect(screen.getByText(/check the points above/i)).toBeTruthy();
  });

  // Found on staging, 14 Aug 2026, while proving a customer can see and
  // authorise their box 20 figure. The header read £78.00 over 12 expanded lines
  // of £32.50 — £390.00 — and every OTHER group's header equalled its lines
  // exactly, so this one silently didn't. Aaron's standard is that the customer
  // "needs to be able to see how each figure is made up... for them to reliably
  // authorise them", and this is the screen that has to meet it.
  it("explains an apportioned header that does NOT equal its own payment lines", () => {
    const { container } = render(
      <AuthorizationSummary
        result={result()}
        applied={{
          confirmed: [apportionedClaim()],
          excluded: [],
          outstanding: [],
          // No group is line-editable in these fixtures: none of them exercises the
          // ledger, and an empty set declines every per-line control (fail-closed).
          lineEditableMerchantKeys: new Set<string>(),
          groupWorkShareByMerchantKey: new Map(),
        }}
        flags={[]}
        onAuthorize={vi.fn()}
      />,
    );

    const note = container.querySelector('[data-slot="claim-basis"]');
    expect(note).toBeTruthy();
    // All three figures, because any two of them still leave the customer doing
    // arithmetic they cannot check: the gross they can sum from the lines, the
    // share that was applied, and the claim in the header.
    expect(note?.textContent).toContain("£390.00 total");
    expect(note?.textContent).toContain("20% is business use");
    expect(note?.textContent).toContain("£78.00 is claimed");
  });

  it("shows the BUSINESS share, never the private one it is stored as", () => {
    const { container } = render(
      <AuthorizationSummary
        result={result()}
        applied={{
          confirmed: [apportionedClaim()],
          excluded: [],
          outstanding: [],
          // No group is line-editable in these fixtures: none of them exercises the
          // ledger, and an empty set declines every per-line control (fail-closed).
          lineEditableMerchantKeys: new Set<string>(),
          groupWorkShareByMerchantKey: new Map(),
        }}
        flags={[]}
        onAuthorize={vi.fn()}
      />,
    );
    // 80% PRIVATE is stored; 20% business is what was claimed. Printing "80%"
    // here would be a plausible-looking sentence that contradicts the figure
    // beside it — the one mistake in this note that would survive a read-through.
    expect(
      container.querySelector('[data-slot="claim-basis"]')?.textContent,
    ).not.toContain("80%");
  });

  it("says nothing extra when the claim IS the sum of its lines", () => {
    const { container } = render(
      <AuthorizationSummary
        result={result()}
        applied={applied}
        flags={[]}
        onAuthorize={vi.fn()}
      />,
    );
    // The common case. A note explaining a difference that isn't there is noise
    // on a screen already dense with figures.
    expect(container.querySelector('[data-slot="claim-basis"]')).toBeNull();
  });

  it("explains a cash withdrawal claimed below what was withdrawn", () => {
    const { container } = render(
      <AuthorizationSummary
        result={result()}
        applied={{
          confirmed: [
            apportionedClaim({
              claimablePence: 30_000,
              basis: {
                grossPence: 39_000,
                declaredSpentPence: 30_000,
                privateUsePercent: null,
              },
            }),
          ],
          excluded: [],
          outstanding: [],
          // No group is line-editable in these fixtures: none of them exercises the
          // ledger, and an empty set declines every per-line control (fail-closed).
          lineEditableMerchantKeys: new Set<string>(),
          groupWorkShareByMerchantKey: new Map(),
        }}
        flags={[]}
        onAuthorize={vi.fn()}
      />,
    );
    const note = container.querySelector('[data-slot="claim-basis"]');
    // "withdrawn", not "total" — the gross here is cash out of a machine, and
    // the claim rests on the customer's word about what they spent it on.
    expect(note?.textContent).toContain("£390.00 withdrawn");
    expect(note?.textContent).toContain("£300.00 of it was business spend");
    expect(note?.textContent).toContain("£300.00 is claimed");
  });

  it("explains a cash withdrawal that was BOTH portioned and apportioned", () => {
    // Both reductions on one claim — the case a two-kind basis could not have
    // represented, and the reason the basis carries two nullable reductions
    // instead. See "apportions a cash withdrawal answered as an apportionable
    // category" in lib/live-questions/apply.test.ts.
    const { container } = render(
      <AuthorizationSummary
        result={result()}
        applied={{
          confirmed: [
            apportionedClaim({
              claimablePence: 24_000,
              basis: {
                grossPence: 39_000,
                declaredSpentPence: 30_000,
                privateUsePercent: 20,
              },
            }),
          ],
          excluded: [],
          outstanding: [],
          // No group is line-editable in these fixtures: none of them exercises the
          // ledger, and an empty set declines every per-line control (fail-closed).
          lineEditableMerchantKeys: new Set<string>(),
          groupWorkShareByMerchantKey: new Map(),
        }}
        flags={[]}
        onAuthorize={vi.fn()}
      />,
    );
    const note = container.querySelector('[data-slot="claim-basis"]');
    expect(note?.textContent).toContain("£390.00 withdrawn");
    expect(note?.textContent).toContain("£300.00 of it was business spend");
    expect(note?.textContent).toContain("80% is business use");
    expect(note?.textContent).toContain("£240.00 is claimed");
  });

  describe("the itemisation covers the WHOLE of box 20", () => {
    // Found on production, 21 Aug 2026: a subbie with no statements authorised a
    // £40 figure that was entirely the use-of-home flat rate, and the screen read
    // "What makes up this figure" over an empty list. Every fixture in this file
    // set `useOfHomePence: null`, which is exactly why nothing caught it —
    // lib/recompute/expenses.ts builds the total as
    // confirmedClaims + missingVehicle + mileage + useOfHome, and only the first
    // was ever listed.
    const empty: AppliedAnswers = {
      confirmed: [],
      excluded: [],
      outstanding: [],
      // No group is line-editable in these fixtures: none of them exercises the
      // ledger, and an empty set declines every per-line control (fail-closed).
      lineEditableMerchantKeys: new Set<string>(),
      groupWorkShareByMerchantKey: new Map(),
    };

    it("names the use-of-home allowance when it is the whole figure", () => {
      const { container } = render(
        <AuthorizationSummary
          result={result({
            expenses: {
              confirmedClaimsPence: 0,
              manualCostsPence: 0,
              manualCosts: [],
              missingVehiclePence: 0,
              mileagePence: null,
              useOfHomePence: 4_000,
              totalPence: 4_000,
              withheld: [],
            },
          })}
          applied={empty}
          flags={[]}
        />,
      );
      const rows = container.querySelector('[data-slot="allowances"]');
      expect(rows?.textContent).toContain("Working from home allowance");
      expect(rows?.textContent).toContain("£40.00");
    });

    it("names mileage and vehicle running costs too", () => {
      const { container } = render(
        <AuthorizationSummary
          result={result({
            expenses: {
              confirmedClaimsPence: 0,
              manualCostsPence: 0,
              manualCosts: [],
              missingVehiclePence: 12_000,
              mileagePence: 30_000,
              useOfHomePence: null,
              totalPence: 42_000,
              withheld: [],
            },
          })}
          applied={empty}
          flags={[]}
        />,
      );
      const rows = container.querySelector('[data-slot="allowances"]');
      expect(rows?.textContent).toContain("Mileage allowance");
      expect(rows?.textContent).toContain("£300.00");
      expect(rows?.textContent).toContain("Vehicle running costs");
      expect(rows?.textContent).toContain("£120.00");
    });

    it("lists allowances ALONGSIDE merchant claims, not instead of them", () => {
      const { container } = render(
        <AuthorizationSummary
          result={result({
            expenses: {
              confirmedClaimsPence: 500_000,
              manualCostsPence: 0,
              manualCosts: [],
              missingVehiclePence: 0,
              mileagePence: null,
              useOfHomePence: 4_000,
              totalPence: 504_000,
              withheld: [],
            },
          })}
          applied={{
            confirmed: [claim(500_000)],
            excluded: [],
            outstanding: [],
            // No group is line-editable in these fixtures: none of them exercises the
            // ledger, and an empty set declines every per-line control (fail-closed).
            lineEditableMerchantKeys: new Set<string>(),
            groupWorkShareByMerchantKey: new Map(),
          }}
          flags={[]}
        />,
      );
      expect(container.querySelectorAll('[data-slot="claim"]')).toHaveLength(1);
      expect(
        container.querySelector('[data-slot="allowances"]')?.textContent,
      ).toContain("Working from home allowance");
    });

    it("shows NO heading at all when there is nothing to itemise", () => {
      // The orphaned-heading bug itself. A heading over nothing reads as a broken
      // control, which is how it was reported.
      const { container } = render(
        <AuthorizationSummary
          result={result({
            expenses: {
              confirmedClaimsPence: 0,
              manualCostsPence: 0,
              manualCosts: [],
              missingVehiclePence: 0,
              mileagePence: null,
              useOfHomePence: null,
              totalPence: 0,
              withheld: [],
            },
          })}
          applied={empty}
          flags={[]}
        />,
      );
      expect(container.textContent).not.toContain("What makes up this figure");
      expect(container.querySelector('[data-slot="allowances"]')).toBeNull();
    });

    it("omits a zero component rather than printing £0.00", () => {
      // A £0 row reads as a decided nil claim — the same reason
      // useOfHomeMonthlyRate returns null rather than 0 below the hours floor.
      const { container } = render(
        <AuthorizationSummary
          result={result({
            expenses: {
              confirmedClaimsPence: 0,
              manualCostsPence: 0,
              manualCosts: [],
              missingVehiclePence: 0,
              mileagePence: 0,
              useOfHomePence: 4_000,
              totalPence: 4_000,
              withheld: [],
            },
          })}
          applied={empty}
          flags={[]}
        />,
      );
      const rows = container.querySelector('[data-slot="allowances"]');
      expect(rows?.textContent).not.toContain("Mileage allowance");
      expect(rows?.textContent).not.toContain("£0.00");
    });
  });
});
