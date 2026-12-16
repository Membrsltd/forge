/**
 * test:main runs a Jest globalSetup preflight that loads better-sqlite3
 * once before any suite. On the wrong runtime (Node 20, or an Electron
 * build in place) it must stop the run with one actionable error instead
 * of letting the database suites fail with "Module did not self-register".
 */
import fs from "node:fs";
import path from "node:path";
import { preflightNativeSqlite } from "./preflight.js";

const RAW_ABI_MESSAGE =
  "The module '/repo/node_modules/better-sqlite3/build/Release/better_sqlite3.node'\n" +
  "was compiled against a different Node.js version using\n" +
  "NODE_MODULE_VERSION 127. This version of Node.js requires\n" +
  "NODE_MODULE_VERSION 115. Please try re-compiling or re-installing\n" +
  "the module (for instance, using `npm rebuild` or `npm install`).";

const failingLoad = (error: Error) =>
  jest.fn(() => {
    throw error;
  });

const thrownBy = (fn: () => unknown): Error => {
  try {
    fn();
  } catch (error) {
    return error as Error;
  }
  throw new Error("expected the call to throw");
};

describe("better-sqlite3 preflight", () => {
  it("on Node 20 throws once with `nvm use` before `npm run native:node`, keeping the load error as cause", () => {
    const original = Object.assign(new Error(RAW_ABI_MESSAGE), { code: "ERR_DLOPEN_FAILED" });
    const load = failingLoad(original);

    const error = thrownBy(() => preflightNativeSqlite(load, { node: "20.18.2", modules: "115" }));

    expect(load).toHaveBeenCalledTimes(1);
    expect(error.name).toBe("NativeModuleAbiError");
    expect(error.message).toMatch(/built for a different runtime/);
    expect(error.message).toContain("Node.js v20.18.2");
    expect(error.message).toContain("nvm use");
    expect(error.message).toContain("npm run native:node");
    expect(error.message.indexOf("nvm use")).toBeLessThan(error.message.indexOf("npm run native:node"));
    expect(error.cause).toBe(original);
  });

  it("with an Electron build loaded under Node 22 throws with `npm run native:node`", () => {
    const original = Object.assign(
      new Error("Module did not self-register: '/repo/node_modules/better-sqlite3/build/Release/better_sqlite3.node'."),
      { code: "ERR_DLOPEN_FAILED" },
    );

    const error = thrownBy(() =>
      preflightNativeSqlite(failingLoad(original), { node: "22.22.2", modules: "127" }),
    );

    expect(error.name).toBe("NativeModuleAbiError");
    expect(error.message).toContain("Node.js v22.22.2");
    expect(error.message).toContain("npm run native:node");
    expect(error.message).not.toContain("nvm use");
    expect(error.cause).toBe(original);
  });

  it("passes silently, loading once, when better-sqlite3 loads", () => {
    const load = jest.fn();

    expect(() => preflightNativeSqlite(load)).not.toThrow();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("rethrows an unrelated load error untouched", () => {
    const original = new Error("EACCES: permission denied");

    expect(thrownBy(() => preflightNativeSqlite(failingLoad(original)))).toBe(original);
  });

  it("is wired into jest.config.cjs as globalSetup, so it runs before any suite", () => {
    const rootDir = path.resolve(__dirname, "../..");
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const config = require(path.join(rootDir, "jest.config.cjs")) as { globalSetup?: string };

    expect(typeof config.globalSetup).toBe("string");
    const setupPath = path.resolve(rootDir, String(config.globalSetup).replace("<rootDir>", rootDir));
    expect(setupPath).toBe(path.join(rootDir, "src", "__tests__", "preflight.ts"));
    expect(fs.existsSync(setupPath)).toBe(true);
  });
});
