// Unit tests for the renderer. They run in Node and render components to
// HTML with react-dom/server, so no browser environment is needed.
module.exports = {
  testEnvironment: "node",
  testMatch: ["<rootDir>/test/**/*.test.ts?(x)"],
  moduleNameMapper: {
    // Components import their own stylesheets; the tests only look at markup.
    "\\.css$": "<rootDir>/test/style-stub.cjs",
    // Source files import siblings as "./x.js" (ESM style); resolve the .ts(x).
    "^(\\.{1,2}/.*)\\.js$": "$1",
  },
  transform: {
    "^.+\\.tsx?$": [
      "ts-jest",
      {
        tsconfig: {
          target: "ES2022",
          module: "CommonJS",
          moduleResolution: "Node",
          jsx: "react-jsx",
          esModuleInterop: true,
          strict: true,
          skipLibCheck: true,
          types: ["node"],
        },
      },
    ],
  },
};
