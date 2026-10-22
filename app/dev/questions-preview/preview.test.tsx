// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { buildExpenseForm } from "@/lib/expense-form/build";
import { excludedReviewGroups } from "@/lib/expense-form/review-groups";
import {
  SPECIMEN_VAN,
  specimenAnswers,
  specimenPreviewProposals,
  specimenPreviewStatementFiles,
} from "@/lib/expense-form/specimen-fixture";
import { QuestionsPreview } from "./preview";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
const fileNames = specimenPreviewStatementFiles().map(
  (file) => file.split("/").at(-1) ?? file,
);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  refresh.mockClear();
});

it("has every AI-excluded reason in the opt-in preview, backed by an openable source", () => {
  const proposals = specimenPreviewProposals({ includeExcluded: true });
  const form = buildExpenseForm({
    proposals,
    answers: [],
    taxYear: "2025/26",
    isSpecimen: true,
  });
  const groups = excludedReviewGroups(form);
  expect(groups.map((group) => group.id)).toEqual([
    "protective_clothing",
    "travel_and_accommodation",
    "other",
  ]);
  // Reasons remain available as evidence, rather than creating extra categories.
  expect(
    groups.flatMap((group) =>
      group.cards.map((card) => {
        const origin = card.aiExclusionOrigin;
        if (origin?.kind === "personal") {
          if (origin.personalReason === "food_shopping") return "food";
          if (origin.personalReason === "ordinary_clothing")
            return "ordinary_clothing";
        }
        return origin?.kind;
      }),
    ),
  ).toEqual(
    expect.arrayContaining([
      "never_allowable",
      "food",
      "ordinary_clothing",
      "personal",
      "place_unknown",
      "cash_withdrawal",
    ]),
  );
  const sourceIndex = specimenPreviewStatementFiles().indexOf(
    "preview/excluded-samples.txt",
  );
  expect(sourceIndex).toBeGreaterThan(0);
  expect(
    proposals.find(
      (proposal) => proposal.group.merchantKey === "ordinary-clothing",
    )?.group.lines[0].sourceFileIndex,
  ).toBe(sourceIndex);
});

it("recalculates the preview from selected merchant payments", async () => {
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  render(
    <QuestionsPreview
      proposals={specimenPreviewProposals()}
      fileNames={fileNames}
      fileFamilies={fileNames.map(() => "bank")}
      initialAnswers={[
        ...specimenAnswers(),
        {
          questionId: "confirm_batch:materials-screwfix",
          kind: "confirm_batch",
          accepted: true,
          category: "materials",
        },
      ]}
      van={SPECIMEN_VAN}
    />,
  );

  const summary = screen.getByRole("complementary", {
    name: "Your work costs summary",
  });
  expect(within(summary).getAllByText("£10,519.20").length).toBeGreaterThan(0);

  await userEvent.click(screen.getByRole("button", { name: /^Materials,/ }));
  await userEvent.click(
    screen.getByRole("button", {
      name: /View 12 payments from Travis Perkins/,
    }),
  );
  const materialsCard = document.querySelector('[data-card-id="materials"]');
  expect(materialsCard).not.toBeNull();
  const merchant = within(materialsCard as HTMLElement);
  await userEvent.click(merchant.getByRole("radio", { name: "Some work" }));
  await waitFor(() =>
    expect(within(summary).getAllByText("£2,659.20").length).toBeGreaterThan(0),
  );
  fireEvent.click(
    screen.getByRole("checkbox", {
      name: /Count TRAVIS PERKINS BUILDERS MERCHANT on 2025-04-09 as a work payment/,
    }),
  );
  await waitFor(() =>
    expect(within(summary).getAllByText("£3,379.20").length).toBeGreaterThan(0),
  );
  expect(fetchMock).not.toHaveBeenCalled();

  await waitFor(() =>
    expect(
      screen
        .getByRole("checkbox", {
          name: /Count TRAVIS PERKINS BUILDERS MERCHANT on 2025-04-09 as a work payment/,
        })
        .getAttribute("aria-checked"),
    ).toBe("true"),
  );
  fireEvent.click(
    screen.getByRole("checkbox", {
      name: /Count TRAVIS PERKINS BUILDERS MERCHANT on 2025-04-09 as a work payment/,
    }),
  );
  await waitFor(() =>
    expect(within(summary).getAllByText("£2,659.20").length).toBeGreaterThan(0),
  );
  expect(merchant.getByRole("radio", { name: "All work" })).toBeTruthy();
  expect(merchant.getByRole("radio", { name: "Some work" })).toBeTruthy();
  expect(
    merchant
      .getByRole("radio", { name: "All personal" })
      .getAttribute("aria-checked"),
  ).toBe("true");
  expect(
    merchant.getByRole("combobox", { name: /Category for Travis Perkins/ }),
  ).toBeTruthy();
  expect(merchant.queryByText(/already included a different way/)).toBeNull();
  await userEvent.click(merchant.getByRole("radio", { name: "All work" }));
  await waitFor(() =>
    expect(within(summary).getAllByText("£10,519.20").length).toBeGreaterThan(
      0,
    ),
  );
  expect(fetchMock).not.toHaveBeenCalled();
});

it("saves an unanswered merchant choice locally and adds its costs to the preview", async () => {
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  render(
    <QuestionsPreview
      proposals={specimenPreviewProposals()}
      fileNames={fileNames}
      fileFamilies={fileNames.map(() => "bank")}
      initialAnswers={[
        ...specimenAnswers(),
        {
          questionId: "confirm_batch:materials-screwfix",
          kind: "confirm_batch",
          accepted: true,
          category: "materials",
        },
      ]}
      van={SPECIMEN_VAN}
    />,
  );
  const summary = screen.getByRole("complementary", {
    name: "Your work costs summary",
  });
  const workwear = document.getElementById("review-protective_clothing");
  expect(workwear).not.toBeNull();
  await userEvent.click(
    within(workwear as HTMLElement).getByRole("button", {
      name: /^Workwear & boots,/,
    }),
  );
  await userEvent.click(
    within(workwear as HTMLElement).getByRole("radio", { name: "All work" }),
  );
  await waitFor(() =>
    expect(within(summary).getAllByText("£10,891.20").length).toBeGreaterThan(
      0,
    ),
  );
  expect(fetchMock).not.toHaveBeenCalled();
});

it("opens a payment's own specimen statement in a new tab", async () => {
  const tab = {
    opener: {} as unknown,
    location: { replace: vi.fn() },
  };
  const openTab = vi.fn(() => tab);
  vi.stubGlobal("open", openTab);
  render(
    <QuestionsPreview
      proposals={specimenPreviewProposals()}
      fileNames={fileNames}
      fileFamilies={fileNames.map(() => "bank")}
      initialAnswers={[
        ...specimenAnswers(),
        {
          questionId: "confirm_batch:materials-screwfix",
          kind: "confirm_batch",
          accepted: true,
          category: "materials",
        },
      ]}
      van={SPECIMEN_VAN}
    />,
  );

  await userEvent.click(screen.getByRole("button", { name: /^Materials,/ }));
  await userEvent.click(
    screen.getByRole("button", {
      name: /View 12 payments from Travis Perkins/,
    }),
  );
  await userEvent.click(
    within(
      screen.getByRole("table", { name: "Payments from Travis Perkins" }),
    ).getByRole("button", {
      name: "Open statement-01-2025-04-06-to-2025-05-05.pdf",
    }),
  );
  expect(openTab).toHaveBeenCalledWith(
    "/dev/questions-preview/source/0",
    "_blank",
  );
  expect(tab.opener).toBeNull();
});
