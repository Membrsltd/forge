module.exports = {
  preset: "ts-jest",
  testEnvironment: "node",
  testMatch: ["<rootDir>/src/__tests__/**/*.test.ts"],
  // Stop before any suite if better-sqlite3 is built for another runtime.
  globalSetup: "<rootDir>/src/__tests__/preflight.ts",
  // No test reaches a real service: see the file for what it blocks.
  setupFiles: ["<rootDir>/src/__tests__/setup/no-network.ts"],
  collectCoverageFrom: ["src/**/*.ts", "!src/**/__tests__/**"],
  // A little below what the suite reached (docs/qa/coverage-after.json: lines
  // 75.48, statements 74.29, branches 58.72, functions 72.51), so coverage
  // cannot fall back unnoticed. Applies when Jest collects coverage
  // (npm run test:coverage).
  coverageThreshold: {
    global: { lines: 75, statements: 74, branches: 58, functions: 72 },
  },
  moduleNameMapper: {
    "^(\\.{1,2}/.*)\\.js$": "$1",
  },
  transform: {
    "^.+\\.ts$": [
      "<rootDir>/jest/import-meta-transform.cjs",
      {
        tsconfig: {
          target: "ES2022",
          module: "CommonJS",
          moduleResolution: "Node",
          esModuleInterop: true,
          isolatedModules: true,
        },
        useESM: false,
      },
    ],
  },
};
