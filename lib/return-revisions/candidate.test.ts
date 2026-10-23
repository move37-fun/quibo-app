import { describe, expect, it } from "vitest";
import {
  demoAnswers,
  demoApplied,
  demoResult,
} from "@/app/dev/return-preview/fixture";
import type { LoadedCaseFigure } from "@/lib/recompute/load-case-figure";
import {
  type CandidateDependencies,
  loadRevisionCandidate,
  revisionArtifactDigest,
} from "./candidate";
import type { OwnedRevisionCase } from "./ownership";
import type { PaidReturnPurchase } from "./types";

const owner: OwnedRevisionCase = {
  leadId: "lead",
  profileId: null,
  taxYear: "2025/26",
  subject: { kind: "lead", leadId: "lead" },
  proof: { kind: "token", token: "private" },
};
const purchase: PaidReturnPurchase = {
  id: "purchase",
  leadId: "lead",
  taxYear: "2025/26",
  paymentId: "paid",
  originalAuthorizationId: "original",
};
const load: LoadedCaseFigure = {
  kind: "figure",
  taxYear: "2025/26",
  scopedAnswers: demoAnswers,
  ledgerRows: [],
  figure: {
    kind: "ready",
    result: demoResult,
    applied: demoApplied,
    region: "rest_of_uk",
    flags: [],
  },
};
function deps(): CandidateDependencies {
  return {
    sourceVersion: async () => 0,
    load: async () => structuredClone(load),
    cis: async () => ({
      status: "not_required",
      confirmed: false,
      grossPence: 0,
      deductedPence: 0,
      materialsPence: 0,
      reconciledFiles: 0,
      failedFiles: 0,
      outOfYearFiles: 0,
      evidenceVersion: null,
      claimMaterials: false,
    }),
  };
}
describe("revision candidate consistency", () => {
  it("freezes ready server figures with their complete breakdown", async () => {
    const candidate = await loadRevisionCandidate(owner, purchase, deps());
    expect(candidate).toMatchObject({
      snapshot: {
        taxYear: "2025/26",
        box20: demoResult.boxes.box20,
        calculationBreakdown: { version: 1 },
      },
      sourceVersion: 0,
    });
    expect("digest" in candidate && candidate.digest).toMatch(/^[0-9a-f]{64}$/);
  });
  it("refuses source changes during the case read", async () => {
    let count = 0;
    const d = deps();
    d.sourceVersion = async () => count++;
    expect(await loadRevisionCandidate(owner, purchase, d)).toEqual({
      kind: "error",
      code: "figure_changed",
    });
  });
  it("changes consent digest for a source-only change even when totals are identical", async () => {
    const a = await loadRevisionCandidate(owner, purchase, deps());
    const d = deps();
    d.sourceVersion = async () => 1;
    const b = await loadRevisionCandidate(owner, purchase, d);
    expect("digest" in a && "digest" in b && a.digest !== b.digest).toBe(true);
  });
  it.each(["waiting", "ready", "unavailable"] as const)(
    "refuses %s CIS evidence until confirmed",
    async (status) => {
      const d = deps();
      const base = await d.cis("lead");
      d.cis = async () => ({ ...base, status });
      expect(await loadRevisionCandidate(owner, purchase, d)).toMatchObject({
        kind: "error",
      });
    },
  );
  it("refuses unresolved inputs and another purchase year", async () => {
    const d = deps();
    d.load = async () => ({ kind: "awaiting_processing" });
    expect(await loadRevisionCandidate(owner, purchase, d)).toMatchObject({
      kind: "error",
    });
    expect(
      await loadRevisionCandidate(
        owner,
        { ...purchase, taxYear: "2024/25" },
        deps(),
      ),
    ).toMatchObject({ kind: "error", code: "purchase_unavailable" });
  });
  it("binds consent to changed answers even when the source counter is unchanged", async () => {
    const a = await loadRevisionCandidate(owner, purchase, deps());
    const d = deps();
    d.load = async () => ({ ...structuredClone(load), scopedAnswers: [] });
    const b = await loadRevisionCandidate(owner, purchase, d);
    expect("digest" in a && "digest" in b && a.digest !== b.digest).toBe(true);
  });
  it("changes the artifact digest when the version or amendment instructions change", async () => {
    const digest = "a".repeat(64);
    const original = await revisionArtifactDigest(digest, {
      version: 1,
      filingStatus: "not_filed",
    });
    expect(original).toMatch(/^[0-9a-f]{64}$/);
    expect(
      await revisionArtifactDigest(digest, {
        version: 1,
        filingStatus: "filed",
      }),
    ).not.toBe(original);
    expect(
      await revisionArtifactDigest(digest, {
        version: 2,
        filingStatus: "not_filed",
      }),
    ).not.toBe(original);
  });
});
