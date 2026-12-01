// Jest configuration for the unit/route test suite.
//
// The suite mocks the MySQL pool, so it needs no database: `npm test` is safe on
// a fresh clone. The tests that do hit a real MySQL server live in
// tests/integration and run through jest.integration.config.js instead.
module.exports = {
  testEnvironment: "node",
  testPathIgnorePatterns: ["/node_modules/", "/tests/integration/"],
  collectCoverageFrom: [
    "src/**/*.js",
    // server.js only binds a port; it has no branching logic worth measuring.
    "!src/server.js",
  ],
  coverageReporters: ["text", "text-summary"],
  // Requirement: 70%+ on the critical backend files. The mocked route tests
  // exercise every handler, so the real numbers sit well above this floor; the
  // threshold is here to stop coverage from silently drifting down.
  coverageThreshold: {
    global: {
      statements: 70,
      branches: 70,
      functions: 70,
      lines: 70,
    },
  },
};
