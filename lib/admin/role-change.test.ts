import { describe, expect, it } from "vitest";
import { checkRoleChange } from "./role-change";

// Two distinct uuid-ish ids, so "acting on yourself" vs "acting on someone else"
// is unambiguous in every case below.
const ACTOR = "11111111-1111-1111-1111-111111111111";
const OTHER = "22222222-2222-2222-2222-222222222222";

describe("checkRoleChange", () => {
  it("refuses an admin removing their own admin access", () => {
    const result = checkRoleChange({
      actorId: ACTOR,
      targetId: ACTOR,
      targetCurrentRole: "admin",
      nextRole: "user",
      adminCount: 5,
    });
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("self_demotion");
  });

  it("refuses demoting the last remaining admin", () => {
    const result = checkRoleChange({
      actorId: ACTOR,
      targetId: OTHER,
      targetCurrentRole: "admin",
      nextRole: "user",
      adminCount: 1,
    });
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("last_admin");
  });

  it("allows demoting another admin when others remain", () => {
    const result = checkRoleChange({
      actorId: ACTOR,
      targetId: OTHER,
      targetCurrentRole: "admin",
      nextRole: "user",
      adminCount: 2,
    });
    expect(result.allowed).toBe(true);
    expect(result.reason).toBeNull();
  });

  it("allows promoting a user to admin", () => {
    const result = checkRoleChange({
      actorId: ACTOR,
      targetId: OTHER,
      targetCurrentRole: "user",
      nextRole: "admin",
      adminCount: 1,
    });
    expect(result.allowed).toBe(true);
  });

  it("allows an admin to act on themselves when not removing access", () => {
    const result = checkRoleChange({
      actorId: ACTOR,
      targetId: ACTOR,
      targetCurrentRole: "admin",
      nextRole: "admin",
      adminCount: 1,
    });
    expect(result.allowed).toBe(true);
  });

  // Demoting an already-non-admin version of yourself removes no access, so the
  // self-demotion guard must not fire on it.
  it("allows a non-admin no-op on yourself", () => {
    const result = checkRoleChange({
      actorId: ACTOR,
      targetId: ACTOR,
      targetCurrentRole: "user",
      nextRole: "user",
      adminCount: 3,
    });
    expect(result.allowed).toBe(true);
  });

  // Ordering matters: when you are the last admin AND the target, the message
  // should name the self-demotion, which is the more actionable of the two.
  it("reports self-demotion first when you are also the last admin", () => {
    const result = checkRoleChange({
      actorId: ACTOR,
      targetId: ACTOR,
      targetCurrentRole: "admin",
      nextRole: "user",
      adminCount: 1,
    });
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("self_demotion");
  });

  it("carries a human-readable message on every refusal", () => {
    const refusals = [
      checkRoleChange({
        actorId: ACTOR,
        targetId: ACTOR,
        targetCurrentRole: "admin",
        nextRole: "user",
        adminCount: 5,
      }),
      checkRoleChange({
        actorId: ACTOR,
        targetId: OTHER,
        targetCurrentRole: "admin",
        nextRole: "user",
        adminCount: 1,
      }),
    ];
    for (const r of refusals) {
      expect(r.allowed).toBe(false);
      // A real sentence, not the machine-readable code echoed back.
      expect(String(r.message).length).toBeGreaterThan(10);
      expect(r.message).not.toBe(r.reason);
    }
  });

  it("has no message when the change is allowed", () => {
    const result = checkRoleChange({
      actorId: ACTOR,
      targetId: OTHER,
      targetCurrentRole: "user",
      nextRole: "admin",
      adminCount: 2,
    });
    expect(result.message).toBeNull();
  });
});
