import { CheckCircle2, Circle, XCircle } from "lucide-react";
import { describe, expect, it } from "vitest";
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
