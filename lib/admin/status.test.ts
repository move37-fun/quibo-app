import { Ban, CheckCircle2, Circle, Clock, XCircle } from "lucide-react";
import { describe, expect, it } from "vitest";
import { LEAD_STATUSES } from "./lead-status";
import { statusStyle } from "./status";

describe("statusStyle", () => {
  it("maps positive statuses to the amber default + check icon", () => {
    for (const s of ["succeeded", "PAID", "complete", "active"]) {
      const style = statusStyle(s);
      expect(style.variant).toBe("default");
      expect(style.icon).toBe(CheckCircle2);
    }
  });

  it("maps failures to destructive + X icon", () => {
    const style = statusStyle("failed");
    expect(style.variant).toBe("destructive");
    expect(style.icon).toBe(XCircle);
  });

  it("maps in-flight statuses to neutral secondary", () => {
    expect(statusStyle("pending").variant).toBe("secondary");
    expect(statusStyle("requires_action").variant).toBe("secondary");
  });

  it("maps cancelled/void to secondary", () => {
    expect(statusStyle("canceled").variant).toBe("secondary");
    expect(statusStyle("void").variant).toBe("secondary");
  });

  it("title-cases the label from snake/kebab case", () => {
    expect(statusStyle("requires_action").label).toBe("Requires Action");
    expect(statusStyle("in-progress").label).toBe("In Progress");
  });

  it("is case-insensitive on the bucket match", () => {
    expect(statusStyle("Succeeded").variant).toBe("default");
    expect(statusStyle("FAILED").variant).toBe("destructive");
  });

  it("returns a neutral dash badge for empty/nullish", () => {
    for (const v of [null, undefined, ""]) {
      const style = statusStyle(v);
      expect(style.variant).toBe("outline");
      expect(style.icon).toBe(Circle);
      expect(style.label).toBe("–");
    }
  });

  it("falls back to an outline badge with the raw label for unknown statuses", () => {
    const style = statusStyle("weird_state");
    expect(style.variant).toBe("outline");
    expect(style.icon).toBe(Circle);
    expect(style.label).toBe("Weird State");
  });
});

// The lead pipeline (lib/admin/lead-status.ts) reuses these buckets rather than
// introducing a second styling source. Every stage must resolve to a deliberate
// variant — an accidental fall-through to the outline default would silently make
// the leads table unreadable at a glance.
describe("statusStyle — lead pipeline stages", () => {
  it("styles the two good outcomes as amber positive", () => {
    for (const s of ["filed", "refund_received"]) {
      const style = statusStyle(s);
      expect(style.variant).toBe("default");
      expect(style.icon).toBe(CheckCircle2);
    }
  });

  it("styles mid-flight stages as neutral secondary with a clock", () => {
    for (const s of [
      "contacted",
      "docs_requested",
      "docs_received",
      "ready_to_file",
    ]) {
      const style = statusStyle(s);
      expect(style.variant).toBe("secondary");
      expect(style.icon).toBe(Clock);
    }
  });

  it("styles a dead lead as cancelled, not as a failure", () => {
    const style = statusStyle("dead");
    expect(style.variant).toBe("secondary");
    expect(style.icon).toBe(Ban);
  });

  it("leaves `new` on the neutral outline default", () => {
    const style = statusStyle("new");
    expect(style.variant).toBe("outline");
    expect(style.icon).toBe(Circle);
    expect(style.label).toBe("New");
  });

  it("gives every stage a non-placeholder label", () => {
    for (const s of LEAD_STATUSES) {
      expect(statusStyle(s).label).not.toBe("–");
    }
  });
});

// admin_audit_log.outcome renders through the `status` column kind, so all three values
// must land on a deliberate variant. The vocabulary is `success` (not `ok`) precisely so
// it reuses the existing POSITIVE bucket — these assertions are what keeps that true.
describe("statusStyle — audit outcomes", () => {
  it("styles a successful action as amber positive", () => {
    const style = statusStyle("success");
    expect(style.variant).toBe("default");
    expect(style.icon).toBe(CheckCircle2);
    expect(style.label).toBe("Success");
  });

  it("styles a denied action as destructive so a refusal stands out", () => {
    const style = statusStyle("denied");
    expect(style.variant).toBe("destructive");
    expect(style.icon).toBe(XCircle);
    expect(style.label).toBe("Denied");
  });

  it("styles a failed action as destructive", () => {
    expect(statusStyle("failed").variant).toBe("destructive");
  });

  it("never falls through to the outline default", () => {
    for (const o of ["success", "denied", "failed"]) {
      expect(statusStyle(o).variant).not.toBe("outline");
    }
  });
});
