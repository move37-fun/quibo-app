import { isUsernameTakenError, USERNAME_TAKEN_ERROR } from "../../contexts/AuthContext";

describe("AuthContext username conflict helpers", () => {
  it("exposes canonical username-taken error code", () => {
    expect(USERNAME_TAKEN_ERROR).toBe("USERNAME_TAKEN");
  });

  it("detects unique violation by postgres code", () => {
    expect(isUsernameTakenError({ code: "23505", message: "duplicate key value violates unique constraint" })).toBe(true);
  });

  it("detects unique violation by constraint name", () => {
    expect(isUsernameTakenError({ message: 'duplicate key value violates unique constraint "profiles_username_key"' })).toBe(true);
  });

  it("ignores unrelated errors", () => {
    expect(isUsernameTakenError({ code: "PGRST301", message: "row-level security policy violation" })).toBe(false);
    expect(isUsernameTakenError({ message: "network error" })).toBe(false);
    expect(isUsernameTakenError(null)).toBe(false);
  });
});
