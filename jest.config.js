module.exports = {
  preset: "jest-expo",
  testMatch: ["**/__tests__/**/*.test.ts?(x)"],
  testPathIgnorePatterns: ["/node_modules/", "/dist/"],
  // Shared setup for mocking native-heavy libraries (Reanimated, Worklets, RNGH, etc.).
  setupFilesAfterEnv: ["<rootDir>/jest.setup.ts"],
};
