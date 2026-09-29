// @vitest-environment jsdom
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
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

it("recalculates the preview when a specimen payment is unticked and ticked again", async () => {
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

  await userEvent.click(
    screen.getByRole("button", {
      name: /View 12 payments from Travis Perkins/,
    }),
  );
  const payment = screen.getByRole("checkbox", {
    name: /Count TRAVIS PERKINS BUILDERS MERCHANT on 2025-04-09 as a work payment/,
  });
  await userEvent.click(payment);
  await waitFor(() =>
    expect(within(summary).getAllByText("£9,799.20").length).toBeGreaterThan(0),
  );
  expect(fetchMock).not.toHaveBeenCalled();

  await userEvent.click(payment);
  await waitFor(() =>
    expect(within(summary).getAllByText("£10,519.20").length).toBeGreaterThan(
      0,
    ),
  );

  await userEvent.click(screen.getByRole("button", { name: "Untick all" }));
  await waitFor(() =>
    expect(within(summary).getAllByText("£2,659.20").length).toBeGreaterThan(0),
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

  await userEvent.click(
    screen.getByRole("button", {
      name: /View 12 payments from Travis Perkins/,
    }),
  );
  await userEvent.click(
    screen.getByRole("button", {
      name: "Open statement-01-2025-04-06-to-2025-05-05.pdf",
    }),
  );
  expect(openTab).toHaveBeenCalledWith(
    "/dev/questions-preview/source/0",
    "_blank",
  );
  expect(tab.opener).toBeNull();
});
