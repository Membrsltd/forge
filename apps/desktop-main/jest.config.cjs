module.exports = {
  preset: "ts-jest",
  testEnvironment: "node",
  testMatch: ["<rootDir>/src/__tests__/**/*.test.ts"],
  // Stop before any suite if better-sqlite3 is built for another runtime.
  globalSetup: "<rootDir>/src/__tests__/preflight.ts",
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
