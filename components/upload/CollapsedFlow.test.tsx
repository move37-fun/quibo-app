// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { CaseDocuments } from "@/components/dashboard/CaseDocuments";
import { CategoryCardGroup } from "@/components/dashboard/CategoryCardGroup";
import { buildExpenseForm } from "@/lib/expense-form/build";
import { specimenProposals } from "@/lib/expense-form/specimen-fixture";
import { DocumentFamilyGroup } from "./DocumentFamilyGroup";
import { DocumentUploadCard } from "./DocumentUploadCard";
import { ParseProgressList } from "./ParseProgressList";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("keeps bank and credit card files in separate collapsed dashboard groups", async () => {
  render(
    <CaseDocuments
      leadId="lead"
      documents={{
        cis: [],
        readFailed: false,
        statements: [
          {
            id: "batch",
            accountLabel: null,
            uploadedAt: null,
            files: [
              {
                name: "bank.pdf",
                index: 0,
                sourceType: "bank",
                sizeBytes: null,
                removeRef: null,
              },
              {
                name: "card.pdf",
                index: 1,
                sourceType: "credit_card",
                sizeBytes: null,
                removeRef: null,
              },
            ],
          },
        ],
      }}
    />,
  );
  const card = screen.getByRole("button", {
    name: "Toggle Credit card statements",
  });
  expect(card.getAttribute("aria-expanded")).toBe("false");
  await userEvent.click(card);
  expect(screen.getByText("card.pdf")).toBeTruthy();
  expect(screen.queryByText("bank.pdf")).toBeNull();
});

it("starts the first-time upload sections closed", async () => {
  render(
    <DocumentUploadCard
      token="tok"
      bankStatementsReceived={false}
      onSubmitted={() => {}}
    />,
  );
  for (const family of [
    "Bank statements",
    "CIS statements",
    "Credit card statements",
  ]) {
    expect(
      screen
        .getByRole("button", { name: `Toggle ${family}` })
        .getAttribute("aria-expanded"),
    ).toBe("false");
  }
  await userEvent.click(
    screen.getByRole("button", { name: "Toggle CIS statements" }),
  );
  expect(screen.getByLabelText("CIS statements")).toBeTruthy();
  expect(screen.queryByLabelText("Bank statements")).toBeNull();
});

it("starts each document family closed and expands independently", async () => {
  const user = userEvent.setup();
  render(
    ["Bank statements", "Credit card statements", "CIS statements"].map(
      (title) => (
        <DocumentFamilyGroup key={title} title={title}>
          <p>{title} files</p>
        </DocumentFamilyGroup>
      ),
    ),
  );
  for (const button of screen.getAllByRole("button"))
    expect(button.getAttribute("aria-expanded")).toBe("false");
  await user.click(
    screen.getByRole("button", { name: "Toggle Bank statements" }),
  );
  expect(screen.getByText("Bank statements files")).toBeTruthy();
  expect(screen.queryByText("CIS statements files")).toBeNull();
});

it("keeps cost groups closed even when answers are outstanding", async () => {
  const cards = buildExpenseForm({
    proposals: specimenProposals(),
    answers: [],
    taxYear: "2025/26",
  }).cards;
  render(
    <CategoryCardGroup
      title="Tools"
      cards={cards}
      reviewGroupId="tools_and_equipment"
      ownership={{ kind: "token", token: "tok" }}
      valuesFor={() => new Map()}
      onChange={() => {}}
      onSave={() => {}}
      onSavePair={() => {}}
      gate={<p>Required answers</p>}
    />,
  );
  const trigger = screen.getByRole("button", { name: /^Tools,/ });
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  expect(
    screen
      .getByText("Required answers")
      .closest("[data-slot='collapsible-content']")
      ?.hasAttribute("hidden"),
  ).toBe(true);
  await userEvent.click(trigger);
  expect(screen.getByText("Required answers")).toBeTruthy();
});

it("does not override collapsed family defaults on the Documents page", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            ok: true,
            progress: {
              files: [{ name: "bank.pdf", state: "read", family: "bank" }],
              read: 1,
              total: 1,
              spendLines: 0,
              merchants: 0,
              categorised: "pending",
            },
          }),
        ),
    ),
  );
  render(<ParseProgressList token="tok" presentation="documents" />);
  const trigger = await screen.findByRole("button", {
    name: /Toggle Bank statements/i,
  });
  await waitFor(() =>
    expect(trigger.getAttribute("aria-expanded")).toBe("false"),
  );
});
