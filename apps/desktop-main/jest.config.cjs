module.exports = {
  preset: "ts-jest",
  testEnvironment: "node",
  testMatch: ["<rootDir>/src/__tests__/**/*.test.ts"],
  // No test reaches a real service: see the file for what it blocks.
  setupFiles: ["<rootDir>/src/__tests__/setup/no-network.ts"],
  collectCoverageFrom: ["src/**/*.ts", "!src/**/__tests__/**"],
  moduleNameMapper: {
    "^(\\.{1,2}/.*)\\.js$": "$1",
  },
  transform: {
    "^.+\\.ts$": [
      "ts-jest",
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
