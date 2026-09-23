import { describe, expect, it } from "vitest";
import {
  attachProfileLabels,
  displayNameFor,
  profileNameMap,
} from "./display-name";

describe("displayNameFor", () => {
  it("prefers the chosen display name over the email", () => {
    expect(
      displayNameFor({
        id: "abc",
        email: "gabriel@move37.fun",
        display_name: "Gabriel Guerin",
      }),
    ).toBe("Gabriel Guerin");
  });

  it("trims the chosen display name", () => {
    expect(
      displayNameFor({ id: "abc", email: "g@x.com", display_name: "  Gab  " }),
    ).toBe("Gab");
  });

  it("falls back to the email when the display name is absent, null or blank", () => {
    // The absent case is the important one: every caller that does not select
    // display_name must keep behaving exactly as it did before the column existed.
    expect(displayNameFor({ id: "abc", email: "gabriel@move37.fun" })).toBe(
      "gabriel",
    );
    for (const display_name of [null, "", "   "]) {
      expect(
        displayNameFor({
          id: "abc",
          email: "gabriel@move37.fun",
          display_name,
        }),
      ).toBe("gabriel");
    }
  });

  it("uses the display name even when there is no email", () => {
    expect(
      displayNameFor({ id: "abc", email: null, display_name: "Aaron" }),
    ).toBe("Aaron");
  });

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
    expect(displayNameFor({ id: "", email: null })).toBe("–");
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
  // The leads view: a live FK with nothing denormalised to fall back to.
  const owner = { column: "assigned_to", as: "assigned_to_label" };

  it("adds a flat label under the synthetic key", () => {
    const rows = [
      { id: "1", assigned_to: "u1" },
      { id: "2", assigned_to: "u2" },
    ];
    expect(attachProfileLabels(rows, owner, names)).toEqual([
      { id: "1", assigned_to: "u1", assigned_to_label: "gabriel" },
      { id: "2", assigned_to: "u2", assigned_to_label: "aaron" },
    ]);
  });

  it("leaves the label undefined for null or unresolvable ids", () => {
    const rows = [
      { id: "1", assigned_to: null },
      { id: "2", assigned_to: "gone" },
    ];
    const out = attachProfileLabels(rows, owner, names);
    expect(out[0].assigned_to_label).toBeUndefined();
    expect(out[1].assigned_to_label).toBeUndefined();
  });

  it("does not mutate the input rows", () => {
    const rows = [{ id: "1", assigned_to: "u1" }];
    attachProfileLabels(rows, owner, names);
    expect(rows[0]).toEqual({ id: "1", assigned_to: "u1" });
  });

  it("preserves every other column", () => {
    const rows = [{ id: "1", assigned_to: "u1", name: "Dave", status: "new" }];
    const [out] = attachProfileLabels(rows, owner, names);
    expect(out).toMatchObject({ name: "Dave", status: "new" });
  });

  // The audit view: actor_id has no FK, so a deleted admin's rows must fall back to
  // the email denormalised at write time rather than collapsing to "—". This is the
  // durability the trail is designed around, so each branch is pinned.
  describe("with a fallback column (admin_audit_log)", () => {
    const actor = {
      column: "actor_id",
      as: "actor_label",
      fallback: "actor_email",
    };

    it("prefers the live profile label over the fallback", () => {
      const rows = [{ actor_id: "u1", actor_email: "gabriel@move37.fun" }];
      expect(attachProfileLabels(rows, actor, names)[0].actor_label).toBe(
        "gabriel",
      );
    });

    it("falls back to the denormalised email when the profile is gone", () => {
      const rows = [{ actor_id: "deleted", actor_email: "sam@old.co" }];
      expect(attachProfileLabels(rows, actor, names)[0].actor_label).toBe(
        "sam@old.co",
      );
    });

    it("falls back when the actor id was never resolved", () => {
      const rows = [{ actor_id: null, actor_email: "sam@old.co" }];
      expect(attachProfileLabels(rows, actor, names)[0].actor_label).toBe(
        "sam@old.co",
      );
    });

    it("treats an empty or non-string fallback as absent", () => {
      const rows = [
        { actor_id: "deleted", actor_email: "" },
        { actor_id: "deleted", actor_email: null },
        { actor_id: null, actor_email: null },
      ];
      for (const out of attachProfileLabels(rows, actor, names)) {
        expect(out.actor_label).toBeUndefined();
      }
    });
  });
});
