// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { CaseDocuments } from "./CaseDocuments";

afterEach(cleanup);

const documents = {
  statements: [
    {
      id: "batch-1",
      accountLabel: "Bank",
      uploadedAt: null,
      files: [
        { name: "bank.pdf", sizeBytes: 100, index: 0, removeRef: "opaque" },
      ],
    },
  ],
  cis: [],
  readFailed: false,
};

describe("CaseDocuments", () => {
  it("offers removal for an editable return", () => {
    render(<CaseDocuments leadId="mine" documents={documents} allowRemoval />);
    fireEvent.click(
      screen.getByRole("button", { name: "Toggle Bank statements" }),
    );
    expect(
      screen.getByRole("button", { name: "Remove from this return" }),
    ).toBeTruthy();
  });

  it("withholds removal after authorisation", () => {
    render(
      <CaseDocuments
        leadId="mine"
        documents={documents}
        allowRemoval={false}
      />,
    );
    expect(
      screen.queryByRole("button", { name: "Remove from this return" }),
    ).toBeNull();
  });
});
