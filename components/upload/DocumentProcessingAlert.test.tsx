import { expect, it } from "vitest";
import type { ParseProgress } from "@/lib/upload/parse-progress";
import { documentProcessingIssue } from "./DocumentProcessingAlert";

it("explains an interrupted read without suggesting a customer retry or exposing internal evidence", () => {
  const progress = {
    files: [
      { name: "bank.pdf", family: "bank", state: "needs_review", reason: null },
    ],
    cis: null,
    categorised: "pending",
    read: 0,
    total: 1,
    spendLines: 0,
    merchants: 0,
    sorting: [],
    blockedFamilies: [],
  } as ParseProgress;
  const issue = documentProcessingIssue(progress, false);
  expect(issue).toEqual({
    title: "A statement needs review",
    description:
      "Reading was interrupted. Quibo needs to check this file before trying again.",
  });
  expect(JSON.stringify(issue)).not.toMatch(
    /retry|request_id|storage_path|upload/i,
  );
});
