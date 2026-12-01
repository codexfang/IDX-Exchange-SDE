// Configuration for the integration suite: these tests talk to a real MySQL
// instance loaded with the RETS dumps and assert against actual rows, so they
// are kept out of `npm test` and run with `npm run test:integration`.
module.exports = {
  testEnvironment: "node",
  rootDir: __dirname,
  testMatch: ["<rootDir>/tests/integration/**/*.integration.test.js"],
  testTimeout: 30000,
};
