import {
  isValidUsername,
  USERNAME_MAX_LENGTH,
  USERNAME_MIN_LENGTH,
} from "../../lib/username-validation";

describe("username-validation", () => {
  it("rejects usernames that start or end with ._-", () => {
    expect(isValidUsername("gabriel-")).toBe(false);
    expect(isValidUsername("gabriel.")).toBe(false);
    expect(isValidUsername("gabriel_")).toBe(false);
    expect(isValidUsername("-gabriel")).toBe(false);
    expect(isValidUsername(".gabriel")).toBe(false);
    expect(isValidUsername("_gabriel")).toBe(false);
  });

  it("accepts well-formed usernames", () => {
    expect(isValidUsername("gabriel")).toBe(true);
    expect(isValidUsername("gabriel-1")).toBe(true);
    expect(isValidUsername("a.b.c")).toBe(true);
    expect(isValidUsername("ab")).toBe(false); // too short
    expect(isValidUsername("a".repeat(USERNAME_MIN_LENGTH))).toBe(true);
  });

  it("enforces max length", () => {
    expect(isValidUsername("a".repeat(USERNAME_MAX_LENGTH))).toBe(true);
    expect(isValidUsername("a".repeat(USERNAME_MAX_LENGTH + 1))).toBe(false);
  });
});
