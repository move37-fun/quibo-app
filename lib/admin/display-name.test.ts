import { describe, expect, it } from "vitest";
import {
  attachProfileLabels,
  displayNameFor,
  profileNameMap,
} from "./display-name";

describe("displayNameFor", () => {
  it("uses the email local-part", () => {
    expect(displayNameFor({ id: "abc", email: "gabriel@move37.fun" })).toBe(
      "gabriel",
    );
    expect(displayNameFor({ id: "abc", email: "aaron.w@example.co.uk" })).toBe(
      "aaron.w",
    );
  });

  it("trims surrounding whitespace", () => {
    expect(displayNameFor({ id: "abc", email: "  gabriel@x.com " })).toBe(
      "gabriel",
    );
  });

  it("falls back to a short id when the email is missing or unusable", () => {
    const id = "0f9c1e2a-4b5d-4c6e-8f70-1a2b3c4d5e6f";
    for (const email of [null, "", "   ", "@nolocal.com"]) {
      expect(displayNameFor({ id, email })).toBe("0f9c1e2a…");
    }
  });

  it("never renders blank when both are missing", () => {
    expect(displayNameFor({ id: "", email: null })).toBe("—");
  });
});

describe("profileNameMap", () => {
  it("maps ids to labels", () => {
    expect(
      profileNameMap([
        { id: "a", email: "gabriel@move37.fun" },
        { id: "b", email: "aaron@move37.fun" },
      ]),
    ).toEqual({ a: "gabriel", b: "aaron" });
  });

  it("is empty for no profiles", () => {
    expect(profileNameMap([])).toEqual({});
  });
});

describe("attachProfileLabels", () => {
  const names = { u1: "gabriel", u2: "aaron" };

  it("adds a flat label under the synthetic key", () => {
    const rows = [
      { id: "1", assigned_to: "u1" },
      { id: "2", assigned_to: "u2" },
    ];
    expect(
      attachProfileLabels(rows, "assigned_to", "assigned_to_label", names),
    ).toEqual([
      { id: "1", assigned_to: "u1", assigned_to_label: "gabriel" },
      { id: "2", assigned_to: "u2", assigned_to_label: "aaron" },
    ]);
  });

  it("leaves the label undefined for null or unresolvable ids", () => {
    const rows = [
      { id: "1", assigned_to: null },
      { id: "2", assigned_to: "gone" },
    ];
    const out = attachProfileLabels(
      rows,
      "assigned_to",
      "assigned_to_label",
      names,
    );
    expect(out[0].assigned_to_label).toBeUndefined();
    expect(out[1].assigned_to_label).toBeUndefined();
  });

  it("does not mutate the input rows", () => {
    const rows = [{ id: "1", assigned_to: "u1" }];
    attachProfileLabels(rows, "assigned_to", "assigned_to_label", names);
    expect(rows[0]).toEqual({ id: "1", assigned_to: "u1" });
  });

  it("preserves every other column", () => {
    const rows = [{ id: "1", assigned_to: "u1", name: "Dave", status: "new" }];
    const [out] = attachProfileLabels(
      rows,
      "assigned_to",
      "assigned_to_label",
      names,
    );
    expect(out).toMatchObject({ name: "Dave", status: "new" });
  });
});
