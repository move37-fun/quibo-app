// @vitest-environment jsdom
import "@/test/dom-stubs";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { DocumentTransactions } from "./DocumentTransactions";

afterEach(cleanup);
it("sorts only the selected file's transactions and keeps reasoning attached to each row", () => {
  const rows = [
    {
      sourceFileIndex: 1,
      name: "Zulu payment",
      merchant: "Zulu",
      category: "Tools",
      reasoning: "Zulu reason",
    },
    {
      sourceFileIndex: 0,
      name: "Another file",
      merchant: "Other",
      category: "Food",
      reasoning: "Different file",
    },
    {
      sourceFileIndex: 1,
      name: "Alpha payment",
      merchant: "Alpha",
      category: "Travel",
      reasoning: "Alpha reason",
    },
  ];
  render(
    <DocumentTransactions
      review={{ kind: "ready", rows }}
      fileIndex={1}
      cis={false}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Transaction name" }));
  const tableRows = screen.getAllByRole("row").slice(1);
  expect(tableRows[0].textContent).toContain(
    "Alpha paymentAlphaTravelAlpha reason",
  );
  expect(tableRows[1].textContent).toContain(
    "Zulu paymentZuluToolsZulu reason",
  );
  expect(screen.queryByText("Another file")).toBeNull();
  expect(rows[0].name).toBe("Zulu payment");
});
