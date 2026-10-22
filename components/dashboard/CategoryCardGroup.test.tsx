// @vitest-environment jsdom
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildLedger } from "@/lib/dispositions/ledger";
import { asProposal, type Proposal } from "@/lib/expense-categorize/types";
import { buildExpenseForm } from "@/lib/expense-form/build";
import { FORM_COPY } from "@/lib/expense-form/copy";
import {
  SPECIMEN_VAN,
  specimenAnswers,
  specimenProposals,
} from "@/lib/expense-form/specimen-fixture";
import type { CardAnswerValue, ExpenseCard } from "@/lib/expense-form/types";
import type { Answer } from "@/lib/live-questions/types";
import { chooseSelectOption } from "@/test/select-option";
import { CategoryCardGroup } from "./CategoryCardGroup";
import { StatementSourceProvider } from "./StatementOpener";

// A stub proof of case ownership — the group only threads this straight
// through to the unmodified ExpenseCardView, never reads it itself.
const OWNERSHIP = { kind: "token", token: "tok" } as const;

// No router in jsdom; ExpenseCardView reaches for next/navigation's
// useRouter() when it saves — same stand-in ExpenseFormPage.test.tsx and
// QuestionRunner.test.tsx use.
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

afterEach(() => {
  cleanup();
  refresh.mockClear();
});

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () => new Response(JSON.stringify({ ok: true }), { status: 201 }),
    ),
  );
});

/**
 * Two merchant groups that both title as "Tools & materials" —
 * `presentationCategoryFor` maps BOTH "materials" and "tools_and_equipment"
 * to "tools_materials", which is exactly the case this component exists to
 * disambiguate (two sibling cards, same heading, no way to tell them apart).
 * Rich's specimen fixture does not contain two same-category groups (each of
 * its six proposal-producing groups maps to a distinct presentation
 * category), so this is a small hand-built fixture rather than a slice of it.
 */
function twoSameCategoryProposals(): readonly Proposal[] {
  return [
    asProposal({
      group: {
        merchantKey: "travis-perkins",
        exampleDescription: "TRAVIS PERKINS",
        lines: [
          {
            date: "2026-01-05",
            description: "TRAVIS PERKINS",
            moneyOutPence: 50_000,
          },
        ],
        totalPence: 50_000,
      },
      outcome: {
        kind: "proposed",
        category: "materials",
        confidence: "high",
        reason: "Builders' merchant.",
      },
    }),
    asProposal({
      group: {
        merchantKey: "screwfix",
        exampleDescription: "SCREWFIX",
        lines: [
          {
            date: "2026-01-12",
            description: "SCREWFIX",
            moneyOutPence: 12_000,
          },
        ],
        totalPence: 12_000,
      },
      outcome: {
        kind: "proposed",
        category: "tools_and_equipment",
        confidence: "high",
        reason: "Tool supplier.",
      },
    }),
  ];
}

function twoSameCategoryCards(): readonly ExpenseCard[] {
  const built = buildExpenseForm({
    proposals: twoSameCategoryProposals(),
    answers: [],
    taxYear: "2025/26",
  }).cards;
  return built.filter(
    (card) => card.presentationCategory === "tools_materials",
  );
}

/** Partial-work fixtures need multiple payments; keep their original £500 total. */
function twoPaymentToolsCard(): ExpenseCard {
  const card = twoSameCategoryCards()[0];
  return {
    ...card,
    groups: card.groups.map((group) => ({
      ...group,
      lines: [
        { ...group.lines[0], moneyOutPence: 25_000 },
        { ...group.lines[0], date: "2026-01-06", moneyOutPence: 25_000 },
      ],
    })),
  };
}

/**
 * The same two same-category groups as `twoSameCategoryCards`, but with
 * Travis Perkins' `confirm_batch` accepted (high confidence -> "confirm_batch",
 * per `decidingAnswer`) and nothing answered for Screwfix. Neither category
 * needs customer apportionment (`config/expense-categories.ts`), so accepting
 * the confirm alone is enough to mint a claim and reach `ready_for_draft` —
 * no hand-written `ExpenseCard`, built through the real
 * `buildExpenseForm`/`asProposal` path like every other fixture here.
 */
function mixedStatusCards(): readonly ExpenseCard[] {
  const answers: readonly Answer[] = [
    {
      questionId: "confirm_batch:travis-perkins",
      kind: "confirm_batch",
      accepted: true,
      category: "materials",
    },
  ];
  const built = buildExpenseForm({
    proposals: twoSameCategoryProposals(),
    answers,
    taxYear: "2025/26",
  }).cards;
  return built.filter(
    (card) => card.presentationCategory === "tools_materials",
  );
}

function specimenCards(): readonly ExpenseCard[] {
  return buildExpenseForm({
    proposals: specimenProposals(),
    answers: specimenAnswers(),
    knownVehicles: [SPECIMEN_VAN],
    taxYear: "2025/26",
    isSpecimen: true,
  }).cards;
}

function renderGroup(
  cards: readonly ExpenseCard[],
  title = "Tools & materials",
  initiallyOpen = true,
) {
  return render(
    <CategoryCardGroup
      initiallyOpen={initiallyOpen}
      title={title}
      cards={cards}
      valuesFor={() => new Map<string, CardAnswerValue>()}
      onChange={() => {}}
      onSave={() => {}}
      onSavePair={() => {}}
      ownership={OWNERSHIP}
      ledgerRows={[]}
    />,
  );
}

describe("CategoryCardGroup", () => {
  it("omits source badges even when statement source metadata is available", () => {
    const cards = twoSameCategoryCards().map((card, index) => ({
      ...card,
      groups: card.groups.map((group) => ({
        ...group,
        lines: group.lines.map((line) => ({ ...line, sourceFileIndex: index })),
      })),
    }));
    render(
      <StatementSourceProvider
        opener={null}
        fileNames={["card-named.pdf", "plain.pdf"]}
        fileFamilies={["bank", "credit_card"]}
      >
        <CategoryCardGroup
          initiallyOpen={true}
          title="Materials"
          cards={cards}
          reviewGroupId="materials"
          valuesFor={() => new Map<string, CardAnswerValue>()}
          onChange={() => {}}
          onSave={() => {}}
          onSavePair={() => {}}
          ownership={OWNERSHIP}
        />
      </StatementSourceProvider>,
    );
    expect(screen.queryByText("Bank")).toBeNull();
    expect(screen.queryByText("Card")).toBeNull();
    expect(screen.queryByText("Statement")).toBeNull();
    cleanup();
    render(
      <StatementSourceProvider
        opener={null}
        fileNames={["card-named.pdf"]}
        fileFamilies={[null]}
      >
        <CategoryCardGroup
          initiallyOpen={true}
          title="Materials"
          cards={[cards[0]]}
          reviewGroupId="materials"
          valuesFor={() => new Map<string, CardAnswerValue>()}
          onChange={() => {}}
          onSave={() => {}}
          onSavePair={() => {}}
          ownership={OWNERSHIP}
        />
      </StatementSourceProvider>,
    );
    expect(screen.queryByText("Statement")).toBeNull();
    expect(screen.queryByText("Card")).toBeNull();
  });

  it("shows payment counts without badges in merchant headings", () => {
    render(
      <CategoryCardGroup
        initiallyOpen={true}
        title="Materials"
        cards={mixedStatusCards()}
        reviewGroupId="materials"
        valuesFor={() => new Map<string, CardAnswerValue>()}
        onChange={() => {}}
        onSave={() => {}}
        onSavePair={() => {}}
        ownership={OWNERSHIP}
      />,
    );

    const headings = document.querySelectorAll("[data-merchant-focus]");
    expect(headings).toHaveLength(2);
    for (const heading of headings) {
      expect(heading.querySelector('[data-slot="badge"]')).toBeNull();
      expect(heading.textContent).toMatch(/1 payment/);
    }
    expect(
      screen.getAllByRole("button", { name: /^View \d+ payments? from/ }),
    ).toHaveLength(2);
  });

  it("keeps a single category row with distinct found and counted amounts", () => {
    render(
      <CategoryCardGroup
        initiallyOpen={true}
        title="Materials"
        cards={mixedStatusCards()}
        reviewGroupId="materials"
        summary={{
          id: "materials",
          foundPence: 62_000,
          countedPence: 50_000,
          waitingPence: 12_000,
          countedPercentLabel: "81%",
        }}
        valuesFor={() => new Map<string, CardAnswerValue>()}
        onChange={() => {}}
        onSave={() => {}}
        onSavePair={() => {}}
        ownership={OWNERSHIP}
      />,
    );

    const trigger = screen.getByRole("button", { name: /^Materials,/ });
    const row = trigger.parentElement?.children.item(1);
    const total = row?.querySelector('[data-slot="category-total"]');
    const titleColumn = row?.children.item(0);
    expect(row?.classList.contains("flex-row")).toBe(true);
    expect(titleColumn?.children.item(0)?.textContent).toBe("Materials");
    expect(titleColumn?.children.item(1)?.getAttribute("data-slot")).toBe(
      "category-merchants",
    );
    expect(
      row?.querySelector('[data-slot="category-merchants"]')?.textContent,
    ).toBe("2 merchants");
    expect(total?.children.item(0)?.textContent).toBe("£620.00 found");
    expect(total?.children.item(1)?.textContent).toBe("£500.00 counted (81%)");
    expect(
      total?.children
        .item(1)
        ?.querySelector("span")
        ?.classList.contains("text-xs"),
    ).toBe(true);
    expect(row?.querySelector('[data-slot="category-meta"]')).toBeNull();
    expect(
      total?.children.item(0)?.classList.contains("text-muted-foreground"),
    ).toBe(true);
    expect(total?.children.item(1)?.classList.contains("font-semibold")).toBe(
      true,
    );
  });

  it("keeps merchant answers visible while only the payment list opens", async () => {
    const proposals = twoSameCategoryProposals();
    const card = twoSameCategoryCards()[0];
    const rows = buildLedger(
      proposals.map((proposal) => proposal.group),
      new Map(
        proposals.map((proposal) => [proposal.group.merchantKey, proposal]),
      ),
      new Map(),
      {
        lineEditableMerchantKeys: new Set([card.id]),
        groupWorkShareByMerchantKey: new Map(),
      },
    );
    render(
      <CategoryCardGroup
        initiallyOpen={true}
        title="Materials"
        cards={[card]}
        reviewGroupId="materials"
        valuesFor={() => new Map<string, CardAnswerValue>()}
        onChange={() => {}}
        onSave={() => {}}
        onSavePair={() => {}}
        ownership={OWNERSHIP}
        ledgerRows={rows}
      />,
    );

    const payments = screen.getByRole("button", {
      name: "View 1 payment from TRAVIS PERKINS",
    });
    expect(payments.textContent).toBe("View 1 payment");
    const merchantHeader = document.querySelector(
      '[data-merchant-focus="travis-perkins"]',
    );
    const reviewHeader = document.querySelector(
      '[data-slot="merchant-review-header"]',
    );
    expect(reviewHeader).toBeTruthy();
    expect(reviewHeader?.contains(merchantHeader)).toBe(true);
    expect(reviewHeader?.classList.contains("flex-col")).toBe(true);
    expect(merchantHeader?.classList.contains("sm:flex-row")).toBe(true);
    expect(
      within(merchantHeader as HTMLElement)
        .getByText("1 payment")
        .classList.contains("text-muted-foreground"),
    ).toBe(true);
    const answersAndCategory =
      reviewHeader?.lastElementChild?.firstElementChild;
    expect(answersAndCategory?.classList.contains("flex-col")).toBe(true);
    expect(
      within(reviewHeader as HTMLElement).getByRole("radio", {
        name: "All work",
      }),
    ).toBeTruthy();
    expect(
      within(reviewHeader as HTMLElement).getByRole("combobox", {
        name: "Category for TRAVIS PERKINS",
      }),
    ).toBeTruthy();
    expect(merchantHeader?.contains(payments)).toBe(false);
    expect(reviewHeader?.contains(payments)).toBe(true);
    expect(payments.closest('[data-slot="expense-card"]')).toBeTruthy();
    expect(
      screen
        .getByRole("radio", { name: "All work" })
        .compareDocumentPosition(payments) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const category = screen.getByRole("button", { name: /^Materials,/ });
    expect(category.getAttribute("aria-expanded")).toBe("true");
    await userEvent.click(
      within(category.parentElement as HTMLElement).getByText("Materials", {
        exact: true,
      }),
    );
    expect(category.getAttribute("aria-expanded")).toBe("true");
    await userEvent.click(screen.getByText("TRAVIS PERKINS", { exact: true }));
    expect(payments.getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByRole("radio", { name: "All work" })).toBeTruthy();
    expect(screen.queryByTestId("ledger-row")).toBeNull();

    await userEvent.click(payments);
    expect(payments.getAttribute("aria-expanded")).toBe("true");
    expect(payments.textContent).toBe("Hide 1 payment");
    expect(payments.getAttribute("aria-label")).toBe(
      "Hide 1 payment from TRAVIS PERKINS",
    );
    expect(screen.getByRole("radio", { name: "All work" })).toBeTruthy();
    expect(screen.getAllByTestId("ledger-row")).toHaveLength(1);
    expect(
      screen.queryByRole("button", { name: /See the 1 payment/ }),
    ).toBeNull();

    await userEvent.click(payments);
    expect(payments.textContent).toBe("View 1 payment");
    expect(screen.getByRole("radio", { name: "All work" })).toBeTruthy();
    expect(screen.queryByTestId("ledger-row")).toBeNull();
  });

  it("lets a merchant choose a category without opening payments, then saves it with the work decision", async () => {
    const card = twoSameCategoryCards()[0];
    const save = vi.fn();
    render(
      <CategoryCardGroup
        initiallyOpen={true}
        title="Materials"
        cards={[card]}
        reviewGroupId="materials"
        valuesFor={() => new Map<string, CardAnswerValue>()}
        onChange={() => {}}
        onSave={save}
        onSavePair={() => {}}
        ownership={OWNERSHIP}
      />,
    );

    const category = screen.getByRole("combobox", {
      name: "Category for TRAVIS PERKINS",
    });
    const payments = screen.getByRole("button", {
      name: "View 1 payment from TRAVIS PERKINS",
    });
    chooseSelectOption(category, "Professional fees");
    expect(save).not.toHaveBeenCalled();
    expect(payments.getAttribute("aria-expanded")).toBe("false");

    await userEvent.click(screen.getByRole("radio", { name: "All work" }));
    expect(save).toHaveBeenCalledWith({
      questionId: "confirm_batch:travis-perkins",
      kind: "confirm_batch",
      accepted: true,
      category: "professional_fees",
    });
    expect(payments.getAttribute("aria-expanded")).toBe("false");
  });

  it("saves a changed merchant category with its existing work decision", () => {
    const card = mixedStatusCards()[0];
    const save = vi.fn();
    render(
      <CategoryCardGroup
        initiallyOpen={true}
        title="Materials"
        cards={[card]}
        reviewGroupId="materials"
        valuesFor={() => new Map<string, CardAnswerValue>()}
        onChange={() => {}}
        onSave={save}
        onSavePair={() => {}}
        ownership={OWNERSHIP}
      />,
    );

    chooseSelectOption(
      screen.getByRole("combobox", {
        name: "Category for TRAVIS PERKINS",
      }),
      "Professional fees",
    );
    expect(save).toHaveBeenCalledWith({
      questionId: "confirm_batch:travis-perkins",
      kind: "confirm_batch",
      accepted: true,
      category: "professional_fees",
    });
  });

  it("keeps the work percentage visible and saves a partial amount with the chosen category", async () => {
    const card = twoPaymentToolsCard();
    const savePair = vi.fn();
    function InteractiveGroup() {
      const [values, setValues] = useState<
        ReadonlyMap<string, CardAnswerValue>
      >(new Map());
      return (
        <CategoryCardGroup
          initiallyOpen={true}
          title="Materials"
          cards={[card]}
          reviewGroupId="materials"
          valuesFor={() => values}
          onChange={(_, fieldId, value) =>
            setValues((previous) => {
              const next = new Map(previous);
              if (value === null) next.delete(fieldId);
              else next.set(fieldId, value);
              return next;
            })
          }
          onSave={() => {}}
          onSavePair={savePair}
          ownership={OWNERSHIP}
        />
      );
    }
    render(<InteractiveGroup />);

    const payments = screen.getByRole("button", {
      name: "View 2 payments from TRAVIS PERKINS",
    });
    await userEvent.click(screen.getByRole("radio", { name: "Some work" }));
    chooseSelectOption(
      screen.getByRole("combobox", {
        name: "Category for TRAVIS PERKINS",
      }),
      "Professional fees",
    );
    const percent = screen.getByRole("spinbutton", {
      name: "Percentage of these payments that was for work",
    });
    await userEvent.clear(percent);
    await userEvent.type(percent, "40");
    await userEvent.tab();

    expect(payments.getAttribute("aria-expanded")).toBe("true");
    expect(savePair).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "confirm_batch", accepted: true }),
      expect.objectContaining({ kind: "group_work_amount", workPence: 25_000 }),
    );
    expect(savePair).toHaveBeenCalledWith(
      {
        questionId: "confirm_batch:travis-perkins",
        kind: "confirm_batch",
        accepted: true,
        category: "professional_fees",
      },
      {
        questionId: "group_work_amount:travis-perkins",
        kind: "group_work_amount",
        merchantKey: "travis-perkins",
        workPence: 20_000,
      },
    );
  });

  it("uses one percentage input without shortcut buttons or redundant merchant help", async () => {
    const card = twoPaymentToolsCard();
    const savePair = vi.fn();
    function InteractiveGroup() {
      const [values, setValues] = useState<
        ReadonlyMap<string, CardAnswerValue>
      >(new Map());
      return (
        <CategoryCardGroup
          initiallyOpen={true}
          title="Materials"
          cards={[card]}
          reviewGroupId="materials"
          valuesFor={() => values}
          onChange={(_, fieldId, value) =>
            setValues((previous) => {
              const next = new Map(previous);
              if (value === null) next.delete(fieldId);
              else next.set(fieldId, value);
              return next;
            })
          }
          onSave={() => {}}
          onSavePair={savePair}
          ownership={OWNERSHIP}
        />
      );
    }
    render(<InteractiveGroup />);
    await userEvent.click(screen.getByRole("radio", { name: "Some work" }));

    expect(
      (
        screen.getByRole("spinbutton", {
          name: "Percentage of these payments that was for work",
        }) as HTMLInputElement
      ).value,
    ).toBe("50");
    expect(
      screen.getByRole("button", {
        name: "Hide 2 payments from TRAVIS PERKINS",
      }),
    ).toBeTruthy();
    expect(screen.getAllByRole("spinbutton")).toHaveLength(1);
    for (const share of [25, 50, 75, 90]) {
      expect(screen.queryByRole("button", { name: `${share}%` })).toBeNull();
    }
    expect(
      screen.queryByText(/Leave out anything bought for personal use/),
    ).toBeNull();
    expect(
      screen.queryByText("Move these payments between standard cost groups."),
    ).toBeNull();
    expect(
      screen.queryByText(
        "Use one percentage for this merchant. Untick any payment that should not count.",
      ),
    ).toBeNull();
    const share = screen.getByRole("spinbutton", {
      name: "Percentage of these payments that was for work",
    });
    await userEvent.clear(share);
    await userEvent.type(share, "75");
    await userEvent.tab();
    expect(savePair).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "confirm_batch", accepted: true }),
      expect.objectContaining({ kind: "group_work_amount", workPence: 37_500 }),
    );
  });

  it("keeps phone merchant controls concise and explains the work share in the category popover", async () => {
    const phone = specimenCards().find(
      (card) => card.presentationCategory === "phone",
    );
    expect(phone).toBeDefined();
    if (!phone) return;
    const save = vi.fn();
    render(
      <CategoryCardGroup
        initiallyOpen={true}
        title="Phone & internet"
        cards={[phone]}
        reviewGroupId="phone_and_internet"
        valuesFor={() => new Map<string, CardAnswerValue>()}
        onChange={() => {}}
        onSave={save}
        onSavePair={() => {}}
        ownership={OWNERSHIP}
      />,
    );

    expect(screen.queryByRole("radio", { name: "All work" })).toBeNull();
    const percentage = screen.getByRole("spinbutton", {
      name: "How much of each bill is for work?",
    }) as HTMLInputElement;
    expect(percentage.value).toBe("50");
    expect(save).not.toHaveBeenCalled();
    await userEvent.clear(percentage);
    await userEvent.type(percentage, "75");
    await userEvent.tab();
    expect(percentage.value).toBe("75");
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "apportionment_work_use",
        workUsePercent: 75,
      }),
    );
    expect(screen.getByRole("combobox", { name: /Category for/ })).toBeTruthy();
    expect(
      screen.queryByText(
        /Phone and internet costs can be claimed for the work share/,
      ),
    ).toBeNull();

    await userEvent.click(
      screen.getByRole("button", { name: "What counts as Phone & internet?" }),
    );
    expect(
      screen.getByText(
        "Only the work share of phone and internet bills counts, including calls and data.",
      ),
    ).toBeTruthy();
  });

  it("keeps workwear merchant controls concise and explains excluded clothes in the category popover", async () => {
    const clothing = specimenCards().find(
      (card) => card.presentationCategory === "clothing",
    );
    expect(clothing).toBeDefined();
    if (!clothing) return;
    render(
      <CategoryCardGroup
        initiallyOpen={true}
        title="Workwear & boots"
        cards={[clothing]}
        reviewGroupId="protective_clothing"
        valuesFor={() => new Map<string, CardAnswerValue>()}
        onChange={() => {}}
        onSave={() => {}}
        onSavePair={() => {}}
        ownership={OWNERSHIP}
      />,
    );

    expect(screen.getByRole("radio", { name: "All work" })).toBeTruthy();
    expect(screen.getByRole("combobox", { name: /Category for/ })).toBeTruthy();
    expect(
      screen.queryByText(/Everyday clothes do not qualify just because/),
    ).toBeNull();

    await userEvent.click(
      screen.getByRole("button", { name: "What counts as Workwear & boots?" }),
    );
    expect(
      screen.getByText(
        "Safety boots, protective clothing, and uniforms can count. Everyday clothes do not, even if worn on site.",
      ),
    ).toBeTruthy();
  });

  it("moves accountant fee guidance from the merchant form into the Professional fees popover", async () => {
    const accountant = specimenCards().find(
      (card) => card.presentationCategory === "accountancy",
    );
    expect(accountant).toBeDefined();
    if (!accountant) return;
    const accountantCards = [accountant];
    function AccountantGroupHarness() {
      const [values, setValues] = useState(new Map<string, CardAnswerValue>());
      return (
        <CategoryCardGroup
          initiallyOpen={true}
          title="Professional fees"
          cards={accountantCards}
          reviewGroupId="professional_fees"
          valuesFor={() => values}
          onChange={(_cardId, fieldId, value) =>
            setValues((current) => {
              const next = new Map(current);
              if (value === null) next.delete(fieldId);
              else next.set(fieldId, value);
              return next;
            })
          }
          onSave={() => {}}
          onSavePair={() => {}}
          ownership={OWNERSHIP}
        />
      );
    }
    render(<AccountantGroupHarness />);

    const choice = screen.getByLabelText("What did the accountant do?");
    expect(
      screen.queryByText(/The fee may cover business accounts/),
    ).toBeNull();
    await userEvent.click(
      within(choice).getByRole("radio", { name: "Some work" }),
    );
    expect(
      screen.getByRole("spinbutton", {
        name: "Percentage of these payments that was for work",
      }),
    ).toBeTruthy();
    expect(
      screen.queryByText(
        "Enter the share for business accounts or bookkeeping.",
      ),
    ).toBeNull();

    await userEvent.click(
      screen.getByRole("button", { name: "What counts as Professional fees?" }),
    );
    const guidance = screen.getByText(/Accountancy, trade body membership/);
    expect(guidance.textContent).toContain(
      "Accountancy, trade body membership and public liability count.",
    );
    expect(guidance.textContent).toContain(
      "Tick only payments for business accounts or bookkeeping.",
    );
  });

  it("shows found, counted and waiting totals in a review group with a compact merchant disclosure", () => {
    const cards = mixedStatusCards();
    render(
      <CategoryCardGroup
        initiallyOpen={true}
        title="Tools & equipment"
        cards={[cards[1]]}
        reviewGroupId="tools_and_equipment"
        manualCosts={[]}
        valuesFor={() => new Map()}
        onChange={() => {}}
        onSave={() => {}}
        onSavePair={() => {}}
        ownership={OWNERSHIP}
        ledgerRows={[]}
      />,
    );
    expect(
      screen.getByRole("button", {
        name: /Tools & equipment.*counted of.*found.*waiting/i,
      }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "View 1 payment from SCREWFIX" }),
    ).toBeTruthy();
  });
  it("shows a saved manual cost in its chosen group even with no statement merchant", () => {
    render(
      <CategoryCardGroup
        initiallyOpen={true}
        title="Professional fees"
        cards={[]}
        reviewGroupId="professional_fees"
        manualCosts={[
          {
            id: "8144c76d-b41b-4494-8142-61891d95ef3f",
            label: "Insurance",
            group: "professional_fees",
            category: "professional_fees",
            month: "2025-09",
            workPence: 12_000,
          },
        ]}
        valuesFor={() => new Map()}
        onChange={() => {}}
        onSave={() => {}}
        onSavePair={() => {}}
        ownership={OWNERSHIP}
        ledgerRows={[]}
      />,
    );
    expect(
      screen.getByRole("button", {
        name: /Professional fees.*£120.00 counted/i,
      }),
    ).toBeTruthy();
    expect(screen.getByText("Insurance")).toBeTruthy();
    expect(screen.getByText(/September 2025/)).toBeTruthy();
  });
  it("renders several merchants under ONE category trigger", async () => {
    const cards = twoSameCategoryCards();
    expect(cards.length).toBe(2);
    renderGroup(cards);

    const triggers = screen.getAllByRole("button", {
      name: /Tools & materials/,
    });
    expect(triggers).toHaveLength(1);

    // Both cards default to "needs_answer" (no answers supplied), so the
    // category already opens on mount; only click if it does not, so this
    // test exercises the grouping invariant regardless of that unrelated
    // (separately tested) default-open behaviour.
    if (triggers[0].getAttribute("aria-expanded") !== "true") {
      await userEvent.click(triggers[0]);
    }

    for (const card of cards) {
      // Anchored: an unanchored regex also matches ExpenseCardView's own
      // "See N payment(s) from <merchant>" statement-opener button once the
      // panel is open (its accessible name contains the merchant name as a
      // substring), which is a second match this query must not accept.
      expect(
        screen.getByRole("button", {
          name: new RegExp(`^${card.merchants[0]}`),
        }),
      ).toBeTruthy();
    }
  });

  it("costs no second click when a category holds exactly one merchant", () => {
    const cards = twoSameCategoryCards().slice(0, 1);
    expect(cards).toHaveLength(1);
    const { container } = renderGroup(cards);

    // ⚠️ AMENDED IN ROUND 2, and the requirement is narrower than the
    // assertion it replaces. This used to demand that no
    // `[data-slot="merchant-section"]` NODE existed. That node now always
    // exists, on purpose: a category's card count moves in both directions
    // while mounted, and a wrapper that appears and disappears rebuilds the
    // card inside it (see `MerchantSection`'s own doc). The user-facing rule
    // was never "no DOM node", it was "no second click" — so what is asserted
    // is that the merchant level contributes no TRIGGER.
    const section = container.querySelector('[data-slot="merchant-section"]');
    expect(section).toBeTruthy();
    // The merchant marker is scoped to this section. A generic nested
    // collapsible-trigger query would also find ExpenseCardView's own payment
    // disclosure, and a direct-child query would miss the new icon button
    // inside its static header.
    expect(section?.querySelector("[data-merchant-trigger]")).toBeNull();
    // And the panel really is open, so the card is reachable with no click at
    // all — a suppressed trigger over a CLOSED panel would hide it for ever.
    expect(
      container.querySelectorAll('[data-slot="expense-card"]'),
    ).toHaveLength(1);
  });

  it("starts collapsed when a card still needs an answer", () => {
    const cards = specimenCards().filter(
      (card) => card.status === "needs_answer",
    );
    expect(cards.length).toBeGreaterThan(0);
    renderGroup(cards, cards[0].title, false);

    // Base UI's real open-state hook: `data-panel-open` is present (empty
    // string) when open, entirely absent — not "false" — when closed.
    const trigger = screen.getByRole("button", {
      name: new RegExp(`^${cards[0].title}`),
    });
    expect(trigger.hasAttribute("data-panel-open")).toBe(false);
  });

  it("stays collapsed when nothing in the category needs an answer", () => {
    const cards = specimenCards().filter(
      (card) => card.status !== "needs_answer",
    );
    expect(cards.length).toBeGreaterThan(0);
    renderGroup(cards, cards[0].title, false);

    const trigger = screen.getByRole("button", {
      name: new RegExp(`^${cards[0].title}`),
    });
    expect(trigger.hasAttribute("data-panel-open")).toBe(false);
  });

  it("opens Materials guidance on click without toggling the cost group", async () => {
    render(
      <CategoryCardGroup
        initiallyOpen={true}
        title="Materials"
        cards={[twoSameCategoryCards()[0]]}
        reviewGroupId="materials"
        valuesFor={() => new Map()}
        onChange={() => {}}
        onSave={() => {}}
        onSavePair={() => {}}
        ownership={OWNERSHIP}
        ledgerRows={[]}
      />,
    );

    const category = screen.getByRole("button", { name: /^Materials,/ });
    const help = screen.getByRole("button", {
      name: "What counts as Materials?",
    });
    expect(category.getAttribute("aria-expanded")).toBe("true");

    await userEvent.click(help);
    expect(category.getAttribute("aria-expanded")).toBe("true");
    expect(
      await screen.findByText(/Only materials you paid for yourself/),
    ).toBeTruthy();
    expect(
      document.querySelector('[data-slot="popover-content"]'),
    ).toBeTruthy();

    await userEvent.keyboard("{Escape}");
    await waitFor(() => {
      expect(
        document.querySelector('[data-slot="popover-content"]'),
      ).toBeNull();
    });
  });

  // Food guidance belongs in the info popover even when the group is open;
  // repeating it above the payment list made the same copy appear twice.
  it("keeps food guidance in the info popover without repeating it in the group", async () => {
    const cards = specimenCards().filter(
      (card) => card.presentationCategory === "subsistence",
    );
    expect(cards.length).toBeGreaterThan(0);
    renderGroup(cards, "Food");

    const help = screen.getByRole("button", { name: "What counts as Food?" });
    // ⛔ A SIBLING OF THE CATEGORY TRIGGER, NOT A CHILD. Nested buttons are
    // invalid HTML and the outer one swallows the tap, so this asserts the
    // separation rather than trusting the markup to have kept it.
    expect(screen.getByRole("button", { name: /^Food,/ }).contains(help)).toBe(
      false,
    );
    const category = screen.getByRole("button", { name: /^Food,/ });
    if (category.getAttribute("aria-expanded") !== "true") {
      await userEvent.click(category);
    }
    expect(screen.queryByText(/Select each eligible payment/)).toBeNull();

    // Keyboard activation opens the same guidance as a pointer click.
    help.focus();
    await userEvent.keyboard("{Enter}");
    // Scoped to the popup so the assertion proves that the info control opens
    // the guidance, rather than finding unrelated text elsewhere in the group.
    await waitFor(() => {
      expect(
        document.querySelector('[data-slot="popover-content"]')?.textContent,
      ).toContain(FORM_COPY.foodQualifies);
    });
  });

  it("offers no such guidance on a category that is not a grey area", () => {
    const cards = twoSameCategoryCards();
    renderGroup(cards);

    expect(
      screen.queryByRole("button", { name: /^What counts as/ }),
    ).toBeNull();
  });

  it("seeds each merchant's own open state from ITS card, not the category's", () => {
    // Fix round 1, Task 4 review: `MerchantSection`'s own initialiser
    // (CategoryCardGroup.tsx) had no test exercising it — the two-merchant
    // test above only asserts the trigger EXISTS, which CollapsibleTrigger
    // always renders regardless of open/closed, and `twoSameCategoryCards`
    // gives both cards the same status so no fixture could tell an open
    // merchant from a closed one. This fixture has one of each.
    const cards = mixedStatusCards();
    expect(cards).toHaveLength(2);
    const needsAnswer = cards.find((card) => card.status === "needs_answer");
    const readyForDraft = cards.find(
      (card) => card.status === "ready_for_draft",
    );
    expect(needsAnswer).toBeDefined();
    expect(readyForDraft).toBeDefined();
    if (!needsAnswer || !readyForDraft) return;

    renderGroup(cards);

    // The category itself opens (one card still needs an answer), so both
    // merchant panels are mounted to query against.
    const openTrigger = screen.getByRole("button", {
      name: new RegExp(`^${needsAnswer.merchants[0]}`),
    });
    const closedTrigger = screen.getByRole("button", {
      name: new RegExp(`^${readyForDraft.merchants[0]}`),
    });
    expect(openTrigger.hasAttribute("data-panel-open")).toBe(true);
    expect(closedTrigger.hasAttribute("data-panel-open")).toBe(false);
  });

  it("says the category name ONCE, not again on every card inside it", async () => {
    const cards = twoSameCategoryCards();
    // The premise: `build.ts` titles each card at the CATEGORY level, so both
    // of these carry the very words the group header carries.
    expect(cards.every((card) => card.title === "Tools & materials")).toBe(
      true,
    );
    renderGroup(cards);

    const trigger = screen.getByRole("button", {
      name: /Tools & materials/,
    });
    if (trigger.getAttribute("aria-expanded") !== "true") {
      await userEvent.click(trigger);
    }
    // The cards really are mounted (so this is not the absence of a panel)...
    expect(
      document.querySelectorAll('[data-slot="expense-card"]'),
    ).toHaveLength(2);
    // ...and the heading appears exactly once, in the static header.
    expect(screen.getAllByText("Tools & materials")).toHaveLength(1);
  });

  it("keeps a card's title where it says something the group heading does not", async () => {
    // A vehicle card titles itself "Van costs" (`vehicleCardTitle`) under a
    // generic "Vehicle costs" group — the one case where suppressing the
    // card's title would delete information rather than a duplicate.
    const van = specimenCards().filter(
      (card) => card.presentationCategory === "vehicle",
    );
    expect(van).toHaveLength(1);
    expect(van[0].title).toBe("Van costs");
    renderGroup(van, "Vehicle costs");

    const trigger = screen.getByRole("button", { name: /Vehicle costs/ });
    if (trigger.getAttribute("aria-expanded") !== "true") {
      await userEvent.click(trigger);
    }
    expect(screen.getByText("Van costs")).toBeTruthy();
  });

  /**
   * ⛔ THE BADGE HAD NO TEST IN EITHER STATE. The only `needsAnswerBadge`
   * assertions in the suite were scoped INSIDE a card, so deleting this badge,
   * making it unconditional, or inverting it all passed the whole suite — the
   * requirement lived in a commit message and nowhere executable.
   *
   * ⚠️ BOTH HALVES MATTER. The presence check alone would pass an
   * unconditional badge; the page-wide count is what pins "only while closed",
   * because an open row's card renders its own and two of them on screen is
   * the thing the conditional exists to prevent.
   */
  it("badges a needs-answer merchant row only while it is CLOSED", async () => {
    const cards = mixedStatusCards();
    const needsAnswer = cards.find((card) => card.status === "needs_answer");
    expect(needsAnswer).toBeDefined();
    if (!needsAnswer) return;
    renderGroup(cards);

    const trigger = screen.getByRole("button", {
      name: new RegExp(`^${needsAnswer.merchants[0]}`),
    });

    // OPEN, seeded from its own status. The card inside carries the badge, so
    // the merchant row must not repeat it. The category header has its own
    // status line outside this merchant section.
    expect(trigger.hasAttribute("data-panel-open")).toBe(true);
    const header = trigger.parentElement as HTMLElement;
    const merchantSection = trigger.closest('[data-slot="merchant-section"]');
    expect(merchantSection).toBeTruthy();
    expect(within(header).queryByText(FORM_COPY.needsAnswerBadge)).toBeNull();
    expect(
      within(merchantSection as HTMLElement).getAllByText(
        FORM_COPY.needsAnswerBadge,
      ),
    ).toHaveLength(1);

    // CLOSED: Base UI unmounts the panel, taking the card's own badge with it,
    // so the row has to say it itself — and still only once.
    await userEvent.click(trigger);
    expect(trigger.hasAttribute("data-panel-open")).toBe(false);
    expect(within(header).getByText(FORM_COPY.needsAnswerBadge)).toBeTruthy();
    expect(
      within(merchantSection as HTMLElement).getAllByText(
        FORM_COPY.needsAnswerBadge,
      ),
    ).toHaveLength(1);
  });

  it("says an answered merchant row is answered, rather than leaving it a bare amount", () => {
    const cards = mixedStatusCards();
    const answered = cards.find((card) => card.status === "ready_for_draft");
    expect(answered).toBeDefined();
    if (!answered) return;
    renderGroup(cards);

    // Closed, because nothing on it needs answering — the state in which the
    // row used to read as chevron, name and amount with nothing to say what
    // it was.
    const trigger = screen.getByRole("button", {
      name: new RegExp(`^${answered.merchants[0]}`),
    });
    expect(trigger.hasAttribute("data-panel-open")).toBe(false);
    const header = trigger.parentElement as HTMLElement;
    expect(within(header).getByText("Answered")).toBeTruthy();
    // Never the other word: this row is not asking for anything.
    expect(within(header).queryByText(FORM_COPY.needsAnswerBadge)).toBeNull();
  });

  /**
   * ⚠️ A VEHICLE CARD IS THE EXCEPTION TO "one card, one merchant". It
   * aggregates fuel, garage, insurer and DVLA — all `motor_and_fuel`, all
   * arriving as separate groups (`ExpenseCard.groups`' own doc) — so counting
   * cards told a subbie with Shell and a garage "Vehicle costs, 1 merchant",
   * and naming the row `merchants[0]` labelled the whole set "Shell".
   */
  /** One vehicle card aggregating THREE motor groups, as a real case does. */
  function multiMerchantVehicleCard(
    answers: readonly Answer[] = [],
    knownVehicles: readonly (typeof SPECIMEN_VAN)[] = [SPECIMEN_VAN],
  ): ExpenseCard {
    const motor = (key: string, name: string, pence: number) =>
      asProposal({
        group: {
          merchantKey: key,
          exampleDescription: name,
          lines: [
            { date: "2026-01-03", description: name, moneyOutPence: pence },
          ],
          totalPence: pence,
        },
        outcome: {
          kind: "proposed",
          category: "motor_and_fuel",
          confidence: "high",
          reason: "Vehicle running cost.",
        },
      });
    const built = buildExpenseForm({
      proposals: [
        motor("shell", "SHELL", 30_000),
        motor("kwik-fit", "KWIK FIT", 18_000),
        motor("dvla", "DVLA", 12_000),
      ],
      answers,
      knownVehicles,
      taxYear: "2025/26",
    });
    const card = built.cards.find((c) => c.presentationCategory === "vehicle");
    if (!card) throw new Error("fixture produced no vehicle card");
    return card;
  }

  it("shows each motor merchant and its category when the customer answered no van", async () => {
    const noVan = multiMerchantVehicleCard(
      [{ questionId: "vehicle_roster", kind: "vehicle_roster", vehicles: [] }],
      [],
    );
    expect(noVan.title).toBe("Vehicle costs");
    expect(noVan.status).toBe("excluded");
    expect(noVan.noVanAnswer).toBe(true);
    const save = vi.fn();
    render(
      <CategoryCardGroup
        initiallyOpen={true}
        title="Van costs"
        cards={[noVan]}
        reviewGroupId="van"
        valuesFor={() => new Map<string, CardAnswerValue>()}
        onChange={() => {}}
        onSave={save}
        onSavePair={() => {}}
        ownership={OWNERSHIP}
      />,
    );

    expect(screen.queryByRole("note")).toBeNull();
    const sections = document.querySelectorAll(
      '[data-slot="vehicle-merchant-section"]',
    );
    expect(sections).toHaveLength(3);
    for (const group of noVan.groups) {
      const section = [...sections].find(
        (node) => node.getAttribute("data-merchant-key") === group.merchantKey,
      ) as HTMLElement;
      expect(
        within(section).getByRole("combobox", {
          name: `Category for ${group.exampleDescription}`,
        }),
      ).toBeTruthy();
      expect(within(section).queryByRole("radio", { name: "Van" })).toBeNull();
      expect(
        within(section).getByRole("button", {
          name: `Hide 1 payment from ${group.exampleDescription}`,
        }),
      ).toBeTruthy();
    }
    expect(
      screen.queryByRole("button", {
        name: /View 3 payments from Vehicle costs/,
      }),
    ).toBeNull();

    const shell = sections[0] as HTMLElement;
    chooseSelectOption(
      within(shell).getByRole("combobox", { name: "Category for SHELL" }),
      "Materials",
    );
    expect(save).not.toHaveBeenCalled();
    await userEvent.click(
      within(shell).getByRole("button", { name: "Move SHELL to Materials" }),
    );
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        questionId: "confirm_batch:shell",
        kind: "confirm_batch",
        accepted: false,
        category: "materials",
        selectedLineKeys: [],
      }),
    );
  });

  it("separates van setup from merchants without an inner Vehicle costs card", () => {
    const van = multiMerchantVehicleCard();
    const { container } = render(
      <CategoryCardGroup
        initiallyOpen={true}
        title="Van costs"
        cards={[van]}
        reviewGroupId="van"
        gate={<button type="button">Save</button>}
        valuesFor={() => new Map<string, CardAnswerValue>()}
        onChange={() => {}}
        onSave={() => {}}
        onSavePair={() => {}}
        ownership={OWNERSHIP}
      />,
    );

    const category = container.querySelector('[data-slot="category-group"]');
    const divider = category?.querySelector('[data-slot="separator"]');
    const save = screen.getByRole("button", { name: "Save" });
    const firstMerchant = category?.querySelector(
      '[data-slot="vehicle-merchant-section"]',
    );
    expect(divider).toBeNull();
    expect(firstMerchant).toBeTruthy();
    if (!(category instanceof HTMLElement) || !firstMerchant)
      throw new Error("van merchant list missing");
    expect(
      save.compareDocumentPosition(firstMerchant) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(within(category).queryByText("Vehicle costs")).toBeNull();
    expect(
      category.querySelector('[data-slot="merchant-section"]')?.className,
    ).not.toContain("border p-4");
  });

  it("keeps merchant categories available when mileage already covers van running costs", () => {
    const mileage = multiMerchantVehicleCard([
      {
        questionId: "vehicle_roster",
        kind: "vehicle_roster",
        vehicles: [SPECIMEN_VAN],
      },
      {
        questionId: `motor_method:${SPECIMEN_VAN.id}`,
        kind: "motor_method",
        vehicleId: SPECIMEN_VAN.id,
        method: "mileage",
        businessMiles: 8_000,
      },
    ]);
    expect(mileage.noVanAnswer).toBe(false);
    expect(mileage.exclusionReason).toBe("claimed_elsewhere");
    render(
      <CategoryCardGroup
        initiallyOpen={true}
        title="Van costs"
        cards={[mileage]}
        reviewGroupId="van"
        valuesFor={() => new Map<string, CardAnswerValue>()}
        onChange={() => {}}
        onSave={() => {}}
        onSavePair={() => {}}
        ownership={OWNERSHIP}
      />,
    );
    expect(screen.queryByRole("note")).toBeNull();
    expect(
      screen.getAllByRole("combobox", { name: /^Category for / }),
    ).toHaveLength(3);
    expect(screen.queryAllByRole("radio", { name: "Van" })).toHaveLength(0);
  });

  it("keeps each van merchant's category and payment table in its own card", async () => {
    const van = multiMerchantVehicleCard();
    const onSave = vi.fn();
    const onSaveDispositions = vi.fn(async () => true);
    const rows = van.groups.map((group) => ({
      lineKey: group.merchantKey,
      merchantKey: group.merchantKey,
      date: group.lines[0].date,
      description: group.exampleDescription,
      amountPence: group.totalPence,
      category: "motor_and_fuel" as const,
      workUsePercent: 100,
      source: "suggested" as const,
      sourceFileIndex: null,
      notEditableReason:
        group.merchantKey === "shell" ? null : ("decided_as_a_whole" as const),
    }));
    render(
      <CategoryCardGroup
        initiallyOpen={true}
        title="Vehicle costs"
        cards={[van]}
        reviewGroupId="van"
        valuesFor={() => new Map<string, CardAnswerValue>()}
        onChange={() => {}}
        onSave={onSave}
        onSavePair={() => {}}
        ownership={OWNERSHIP}
        ledgerRows={rows}
        onSaveDispositions={onSaveDispositions}
        paymentSelection
      />,
    );

    const sections = document.querySelectorAll(
      '[data-slot="vehicle-merchant-section"]',
    );
    expect(sections).toHaveLength(3);
    for (const group of van.groups) {
      const section = [...sections].find(
        (node) => node.getAttribute("data-merchant-key") === group.merchantKey,
      ) as HTMLElement | undefined;
      expect(section).toBeTruthy();
      expect(
        within(section as HTMLElement).getAllByText(group.exampleDescription),
      ).toBeTruthy();
      expect(within(section as HTMLElement).queryByRole("radio")).toBeNull();
    }

    expect(
      screen.queryByRole("button", { name: /View 3 payments from Van costs/ }),
    ).toBeNull();
    const shellSection = sections[0] as HTMLElement;
    const kwikFitSection = sections[1] as HTMLElement;
    const dvlaSection = sections[2] as HTMLElement;
    expect(within(shellSection).getByText("£300.00 found")).toBeTruthy();
    expect(within(shellSection).getAllByText("£0.00 counted")).toBeTruthy();
    expect(
      within(shellSection).getByRole("button", {
        name: "Hide 1 payment from SHELL",
      }),
    ).toBeTruthy();
    expect(
      within(shellSection).getByRole("table", {
        name: "Payments from SHELL",
      }),
    ).toBeTruthy();
    expect(within(kwikFitSection).getByRole("table")).toBeTruthy();
    expect(within(dvlaSection).getByRole("table")).toBeTruthy();
    expect(
      screen.getAllByText(
        "Tick only the individual payments that were for work.",
      ),
    ).toHaveLength(1);
    expect(
      screen
        .getByText("Tick only the individual payments that were for work.")
        .closest('[data-slot="alert"]')
        ?.getAttribute("role"),
    ).toBe("note");
    expect(screen.queryByText(/payments ticked\./)).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Confirm these payments" }),
    ).toBeNull();
    expect(
      within(shellSection).queryByText(
        "Tick only the individual payments that were for work.",
      ),
    ).toBeNull();
    const shell = document.querySelector(
      '[data-slot="vehicle-merchant-section"][data-merchant-key="shell"]',
    ) as HTMLElement;
    await userEvent.click(
      within(shell).getByLabelText(
        "Count SHELL on 2026-01-03 as a work payment",
      ),
    );
    expect(onSaveDispositions).toHaveBeenCalledWith([
      expect.objectContaining({
        lineKey: "shell",
        merchantKey: "shell",
        category: "motor_and_fuel",
      }),
    ]);
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        questionId: "confirm_batch:shell",
        kind: "confirm_batch",
        accepted: true,
      }),
    );
    expect(onSave.mock.calls[0][0]).not.toHaveProperty("paymentsConfirmed");
  });

  it("lets a van merchant change category without changing another merchant", async () => {
    const van = multiMerchantVehicleCard();
    const save = vi.fn();
    render(
      <CategoryCardGroup
        initiallyOpen={true}
        title="Vehicle costs"
        cards={[van]}
        reviewGroupId="van"
        valuesFor={() => new Map<string, CardAnswerValue>()}
        onChange={() => {}}
        onSave={save}
        onSavePair={() => {}}
        ownership={OWNERSHIP}
      />,
    );

    const shell = document.querySelector(
      '[data-slot="vehicle-merchant-section"][data-merchant-key="shell"]',
    ) as HTMLElement;
    const kwikFit = document.querySelector(
      '[data-slot="vehicle-merchant-section"][data-merchant-key="kwik-fit"]',
    ) as HTMLElement;
    chooseSelectOption(
      within(shell).getByRole("combobox", { name: "Category for SHELL" }),
      "Materials",
    );
    expect(save).not.toHaveBeenCalled();
    expect(
      within(kwikFit).getByRole("combobox", { name: "Category for KWIK FIT" })
        .textContent,
    ).toContain("Van costs");

    await userEvent.click(
      within(shell).getByRole("button", { name: "Move SHELL to Materials" }),
    );
    expect(save).toHaveBeenCalledWith({
      questionId: "confirm_batch:shell",
      kind: "confirm_batch",
      accepted: false,
      category: "materials",
      reviewGroup: undefined,
      paymentsConfirmed: undefined,
      selectedLineKeys: [],
    });
    expect(
      within(kwikFit).getByRole("combobox", { name: "Category for KWIK FIT" })
        .textContent,
    ).toContain("Van costs");
  });

  it("saves a category correction for a previously confirmed van merchant", () => {
    const van = multiMerchantVehicleCard([
      {
        questionId: "confirm_batch:shell",
        kind: "confirm_batch",
        accepted: true,
        category: "motor_and_fuel",
      },
    ]);
    const save = vi.fn();
    render(
      <CategoryCardGroup
        initiallyOpen={true}
        title="Vehicle costs"
        cards={[van]}
        reviewGroupId="van"
        valuesFor={() => new Map<string, CardAnswerValue>()}
        onChange={() => {}}
        onSave={save}
        onSavePair={() => {}}
        ownership={OWNERSHIP}
      />,
    );

    chooseSelectOption(
      screen.getByRole("combobox", { name: "Category for SHELL" }),
      "Tools & equipment",
    );
    expect(save).toHaveBeenCalledWith({
      questionId: "confirm_batch:shell",
      kind: "confirm_batch",
      accepted: false,
      category: "tools_and_equipment",
      reviewGroup: undefined,
      paymentsConfirmed: undefined,
      selectedLineKeys: [],
    });
    chooseSelectOption(
      screen.getByRole("combobox", { name: "Category for SHELL" }),
      "Van costs",
    );
    expect(save).toHaveBeenLastCalledWith({
      questionId: "confirm_batch:shell",
      kind: "confirm_batch",
      accepted: true,
      category: "motor_and_fuel",
      reviewGroup: undefined,
      paymentsConfirmed: undefined,
    });
  });

  it("moves a van merchant to Phone & internet without claiming it before a work share", () => {
    const van = multiMerchantVehicleCard([
      {
        questionId: "confirm_batch:shell",
        kind: "confirm_batch",
        accepted: true,
        category: "motor_and_fuel",
      },
    ]);
    const save = vi.fn();
    const savePair = vi.fn();
    render(
      <CategoryCardGroup
        initiallyOpen={true}
        title="Vehicle costs"
        cards={[van]}
        reviewGroupId="van"
        valuesFor={() => new Map<string, CardAnswerValue>()}
        onChange={() => {}}
        onSave={save}
        onSavePair={savePair}
        ownership={OWNERSHIP}
      />,
    );

    chooseSelectOption(
      screen.getByRole("combobox", { name: "Category for SHELL" }),
      "Phone & internet",
    );
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        questionId: "confirm_batch:shell",
        accepted: false,
        category: "phone_and_internet",
      }),
    );
    expect(savePair).not.toHaveBeenCalled();
  });

  it("counts the merchants a vehicle card aggregates, not the one card", () => {
    const van = multiMerchantVehicleCard();
    // The premise: ONE card, several merchant groups. Without this the test
    // would pass on a single-merchant fixture whatever the implementation.
    expect(van.merchants.length).toBeGreaterThan(1);
    renderGroup([van], "Vehicle costs");

    const trigger = screen.getByRole("button", { name: /^Vehicle costs/ });
    const expected = `${van.merchants.length} merchants`;
    expect(trigger.getAttribute("aria-label")).toContain(expected);
    expect(trigger.parentElement?.textContent).toContain(expected);
    // Never the card count, which is what it used to say. ⚠️ Asserted against
    // the `aria-label`, NOT `textContent`: the visible spans join on " · " and
    // never on ", ", so a `textContent` check for "1 merchant," could not fail
    // under any implementation.
    expect(trigger.getAttribute("aria-label")).not.toContain("1 merchant,");
  });

  it("names a multi-merchant row by its title, never by one arbitrary merchant", () => {
    // A second card so the merchant level is not flattened away.
    const van = multiMerchantVehicleCard();
    const other = twoSameCategoryCards()[0];
    renderGroup([van, other], "Vehicle costs");

    // `merchants[0]` would label a row covering several suppliers with just
    // one of their names, in the visible text AND in the accessible name.
    const row = screen.getByRole("button", {
      name: new RegExp(`^${van.title}`),
    });
    expect(row).toBeTruthy();
    expect(row.getAttribute("aria-label")).not.toContain(van.merchants[0]);
    expect(
      within(row.parentElement as HTMLElement).getByText(van.title),
    ).toBeTruthy();
  });

  it("totals the group's statement amount in the header", () => {
    const cards = twoSameCategoryCards();
    renderGroup(cards);

    const trigger = screen.getByRole("button", {
      name: /Tools & materials/,
    });
    // ⚠️ A LITERAL, not `formatPence(cards.reduce(...))`. Recomputing the
    // component's own sum here would catch "renders no total" and nothing
    // else: summing the WRONG FIELD, or the claimable rather than the
    // statement total, would move both sides together and still pass. The
    // fixture is £500.00 (Travis Perkins) + £120.00 (Screwfix).
    expect(trigger.parentElement?.textContent).toContain("£620.00");
  });

  /**
   * ⛔ ONE LINE, TWO DENOMINATORS, AND THE SUBBIE CAN ONLY READ THEM AS A
   * RATIO. The settled side used to say `${cards.length} answered` while the
   * left-hand side counts MERCHANTS, so a vehicle category read
   * "3 merchants · 1 answered · £372.00" — two of three still to do, on a
   * screen where the truth is one card, fully answered. Re-basing the count on
   * merchants would be a different lie (merchants inside an aggregated vehicle
   * card are not individually answerable), so the digit goes.
   *
   * Asserted STRUCTURALLY, on the three parts of the summary rather than one
   * string: a literal check on "All answered" would pass again the moment
   * someone put a count back anywhere else in that half.
   */
  it("states the settled side without a number to read against the merchant count", () => {
    const [answered] = mixedStatusCards().filter(
      (card) => card.status === "ready_for_draft",
    );
    // The premise, because a group with something outstanding takes the other
    // branch entirely and would prove nothing here.
    expect(answered).toBeDefined();
    if (!answered) return;
    renderGroup([answered]);

    const trigger = screen.getByRole("button", { name: /Tools & materials/ });
    const header = trigger.parentElement as HTMLElement;
    const merchantCount =
      header.querySelector('[data-slot="category-merchants"]')?.textContent ??
      "";
    expect(merchantCount).toMatch(/merchants?$/);
    expect(merchantCount).toMatch(/\d/);
    // The status remains separate from the merchant count; it has no number.
    expect(
      header.querySelector('[data-slot="category-meta"]')?.textContent,
    ).toBe("All answered");
    // The money, untouched, now in its own slot.
    expect(
      header
        .querySelector('[data-slot="category-total"]')
        ?.textContent?.startsWith("£"),
    ).toBe(true);
    // And the accessible name says the same thing, since that is what a
    // screen-reader user hears instead of the spans.
    expect(trigger.getAttribute("aria-label")).toContain(", All answered, ");
  });

  /**
   * ⛔ THE OUTSTANDING SIDE CARRIED THE SAME LIE AND WAS MISSED FIRST TIME.
   * `${outstanding} answer` counted CARDS too, so this exact multi-merchant
   * vehicle fixture (one card, still `needs_answer`) used to render
   * "3 merchants · 1 to answer · £372.00", which reads as two of three
   * merchants already done when NONE of the aggregated spend has been
   * answered yet. That is the worse direction (it UNDER-states outstanding
   * work): a card can never leave this branch on its own, so nobody would
   * catch the miscount the way the settled-side fix "usually right" its way
   * out of the same bug.
   */
  it("states the outstanding side without a number to read against the merchant count", () => {
    const van = multiMerchantVehicleCard();
    // The premise: one CARD, several MERCHANTS, still outstanding. Without
    // this the test would pass on a single-merchant fixture whatever the
    // implementation, the same gap the settled-side test guards against.
    expect(van.merchants.length).toBeGreaterThan(1);
    expect(van.status).toBe("needs_answer");
    renderGroup([van], "Vehicle costs");

    const trigger = screen.getByRole("button", { name: /^Vehicle costs/ });
    const header = trigger.parentElement as HTMLElement;
    const merchantCount =
      header.querySelector('[data-slot="category-merchants"]')?.textContent ??
      "";
    expect(merchantCount).toMatch(/merchants?$/);
    expect(merchantCount).toMatch(/\d/);
    // The status remains separate from the merchant count, with no digit.
    expect(
      header.querySelector('[data-slot="category-meta"]')?.textContent,
    ).toBe(FORM_COPY.needsAnswerBadge);
    // The money, untouched, now in its own slot.
    expect(
      header
        .querySelector('[data-slot="category-total"]')
        ?.textContent?.startsWith("£"),
    ).toBe(true);
    // And the accessible name says the same thing.
    expect(trigger.getAttribute("aria-label")).toContain(
      `, ${FORM_COPY.needsAnswerBadge}, `,
    );
  });
});

it("places plain overnight-food guidance above food tables, without adding it to accommodation", async () => {
  const proposals = ["GREGGS", "HOTEL"].map((name) =>
    asProposal({
      group: {
        merchantKey: name,
        exampleDescription: name,
        totalPence: 4200,
        lines: [{ date: "2025-08-12", description: name, moneyOutPence: 4200 }],
      },
      outcome: {
        kind: "proposed",
        category: "travel_and_subsistence",
        confidence: "high",
        reason: "Travel cost.",
      },
    }),
  );
  const answers: Answer[] = [
    { questionId: "stays_away", kind: "stays_away", staysAway: true },
  ];
  const form = buildExpenseForm({ proposals, answers, taxYear: "2025/26" });
  render(
    <CategoryCardGroup
      initiallyOpen={true}
      title="Travel, accommodation & food"
      cards={form.cards.filter((c) => c.id !== "additional_expenses")}
      reviewGroupId="travel_and_accommodation"
      valuesFor={() => new Map()}
      onChange={() => {}}
      onSave={() => {}}
      onSavePair={() => {}}
      ownership={OWNERSHIP}
      ledgerRows={buildLedger(
        proposals.map((p) => p.group),
        new Map(),
        new Map(),
      )}
      paymentSelection
    />,
  );
  expect(
    screen.queryByText("Tick only the individual payments that were for work."),
  ).toBeNull();
  expect(
    screen.queryByText("Tick each payment that was wholly for work."),
  ).toBeNull();
  expect(screen.queryByRole("note")).toBeNull();
  for (const name of ["GREGGS", "HOTEL"]) {
    const button = screen.getByRole("button", {
      name: new RegExp(`(View|Hide) 1 payment from ${name}`),
    });
    if (button.getAttribute("aria-expanded") !== "true")
      await userEvent.click(button);
    const merchant = button.closest(
      '[data-slot="merchant-section"]',
    ) as HTMLElement;
    const instruction = within(merchant).queryByText(
      "Tick only food expenses that happened while you stayed overnight.",
    );
    if (name === "HOTEL") {
      expect(instruction).toBeNull();
      continue;
    }
    expect(instruction).not.toBeNull();
    expect(instruction?.closest('[data-slot="alert"]')).toBeNull();
    const panel = instruction?.closest('[data-slot="collapsible-content"]');
    expect(panel?.className).toContain("border-t");
    const table = within(merchant).getByRole("table");
    expect(
      Boolean(
        (instruction as HTMLElement).compareDocumentPosition(table) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(true);
  }
});

it("includes unsummarised no-stay payments in a category's left-out total", () => {
  const food = specimenCards().find(
    (card) => card.presentationCategory === "subsistence",
  ) as ExpenseCard;
  const cards = [1000, 2000].map((amount, index) => ({
    ...food,
    id: `left-out-${index}`,
    statementTotalPence: amount,
    claimablePence: 0,
    groups: food.groups.map((group) => ({
      ...group,
      merchantKey: `left-out-${index}`,
      totalPence: amount,
    })),
    stayAwayExcluded: index === 1,
  }));
  render(
    <CategoryCardGroup
      initiallyOpen={true}
      title="Travel, accommodation & food"
      cards={cards}
      ownership={OWNERSHIP}
      excluded
      reviewGroupId="travel_and_accommodation"
      excludedRows={[
        {
          merchantKey: "left-out-0",
          reasonId: "food",
          leftOutPence: 1000,
          rescuedFoundPence: 0,
          rescuedCountedPence: 0,
          rescuedPaymentCount: 0,
          destinationGroupIds: [],
        },
      ]}
      valuesFor={() => new Map()}
      onChange={() => {}}
      onSave={() => {}}
      onSavePair={() => {}}
    />,
  );
  expect(screen.getByText("£30.00 left out")).toBeTruthy();
});
