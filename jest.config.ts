import type { Config } from "@jest/types";

const config: Config.InitialOptions = {
  preset: "ts-jest",
  collectCoverage: true,
  coverageProvider: "babel",
  coveragePathIgnorePatterns: ["engine-default", "index"],
  coverageThreshold: {
    global: {
      branches: 100,
      functions: 100,
      lines: 100,
      statements: 100,
    },
  },
  testMatch: ["<rootDir>/engines/*/test/*-test.ts", "<rootDir>/packages/*/test/*-test.ts"],
  // Query engine factory tests time out on earlier Node versions
  testTimeout: 10_000,
};

export default config;
