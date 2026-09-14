/**
 * The British admin URL must keep answering for one release, for the same deploy
 * window as the customer shim. Lower stakes (admin only), tested for the same
 * reason: both shims should disappear together in the contract release, and a pair
 * where only one is covered is the one that gets forgotten.
 *
 * `dynamic` is asserted as well as `POST`: the real route declares
 * `export const dynamic = "force-dynamic"`, and a shim that re-exported only the
 * handler would be analysed differently from the route it fronts.
 *
 * DELETE with the shim in the contract release.
 */
import { describe, expect, it } from "vitest";
import {
  POST as shim,
  dynamic as shimDynamic,
} from "@/app/api/admin/bank-statements/[batchId]/categorise/route";
import {
  POST as real,
  dynamic as realDynamic,
} from "@/app/api/admin/bank-statements/[batchId]/categorize/route";

describe("the .../[batchId]/categorise compatibility shim", () => {
  it("still answers, with the same handler as .../categorize", () => {
    expect(shim).toBe(real);
  });

  it("carries the same route config as the route it fronts", () => {
    expect(shimDynamic).toBe(realDynamic);
    expect(shimDynamic).toBe("force-dynamic");
  });
});
