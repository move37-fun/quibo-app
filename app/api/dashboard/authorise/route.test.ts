/**
 * The British URL must keep answering for one release.
 *
 * A customer's tab loaded before the rename deploy still POSTs to
 * /api/dashboard/authorise, and that request is the one that authorises the return
 * AND takes the filing fee. If this path 404s, a real authorisation is lost on the
 * live paper-post flow, so the shim is the deliverable here, not a detail.
 *
 * Identity rather than behaviour is the right assertion: re-exporting means there is
 * one implementation, so proving both paths resolve to the SAME function proves the
 * old URL cannot drift from the new one. A behavioural test would re-test the real
 * route, which its own suite already covers.
 *
 * DELETE with the shim in the contract release.
 */
import { describe, expect, it } from "vitest";
import { POST as shim } from "@/app/api/dashboard/authorise/route";
import { POST as real } from "@/app/api/dashboard/authorize/route";

describe("the /api/dashboard/authorise compatibility shim", () => {
  it("still answers, with the same handler as /api/dashboard/authorize", () => {
    expect(shim).toBe(real);
  });
});
