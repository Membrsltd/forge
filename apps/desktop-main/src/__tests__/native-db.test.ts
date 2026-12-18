/**
 * better-sqlite3 is compiled for one runtime ABI at a time (Node 22, Node 20
 * and Electron each need their own build). Loading the wrong build throws a
 * raw "NODE_MODULE_VERSION" dlopen error that says nothing about this repo's
 * fix. These tests simulate that load error and pin down the actionable one.
 */

const RAW_ABI_MESSAGE =
  "The module '/repo/node_modules/better-sqlite3/build/Release/better_sqlite3.node'\n" +
  "was compiled against a different Node.js version using\n" +
  "NODE_MODULE_VERSION 127. This version of Node.js requires\n" +
  "NODE_MODULE_VERSION 115. Please try re-compiling or re-installing\n" +
  "the module (for instance, using `npm rebuild` or `npm install`).";

const dlopenError = (message: string) =>
  Object.assign(new Error(message), { code: "ERR_DLOPEN_FAILED" });

// What the Database constructor throws on the next call; null means it works.
let nextLoadError: Error | null = null;

jest.mock("better-sqlite3", () =>
  jest.fn().mockImplementation(() => {
    if (nextLoadError) throw nextLoadError;
    return { open: true };
  }),
);

import { runInNewContext } from "node:vm";
import { explainNativeLoadError, openDatabase } from "../native-db.js";

afterEach(() => {
  nextLoadError = null;
});

const thrownBy = (fn: () => unknown): Error => {
  try {
    fn();
  } catch (error) {
    return error as Error;
  }
  throw new Error("expected the call to throw");
};

describe("openDatabase when better-sqlite3 was built for another runtime", () => {
  it("names the runtime in use, says the build is for a different runtime, and gives both fix commands", () => {
    const original = dlopenError(RAW_ABI_MESSAGE);
    nextLoadError = original;

    const error = thrownBy(() => openDatabase(":memory:"));

    expect(error.name).toBe("NativeModuleAbiError");
    expect(error.message).toContain(`Node.js ${process.version}`);
    expect(error.message).toContain(`NODE_MODULE_VERSION ${process.versions.modules}`);
    expect(error.message).toMatch(/built for a different runtime/);
    expect(error.message).toContain("npm run native:electron");
    expect(error.message).toContain("npm run native:node");
    expect(error.message).toMatch(/npm run native:electron[^\n]*before running the app/);
    expect(error.message).toMatch(/npm run native:node[^\n]*before (running )?tests/);
  });

  it("keeps the original load error as the cause", () => {
    const original = dlopenError(RAW_ABI_MESSAGE);
    nextLoadError = original;

    const error = thrownBy(() => openDatabase(":memory:"));

    expect(error.cause).toBe(original);
  });

  it("reports which ABI the module was actually built for when the loader says so", () => {
    nextLoadError = dlopenError(RAW_ABI_MESSAGE);

    const error = thrownBy(() => openDatabase(":memory:"));

    expect(error.message).toMatch(/built for NODE_MODULE_VERSION 127/);
  });

  it("recognises Electron's 'did not self-register' form of the same mismatch", () => {
    const original = dlopenError(
      "Module did not self-register: '/repo/node_modules/better-sqlite3/build/Release/better_sqlite3.node'.",
    );
    nextLoadError = original;

    const error = thrownBy(() => openDatabase(":memory:"));

    expect(error.name).toBe("NativeModuleAbiError");
    expect(error.cause).toBe(original);
  });

  it("recognises a load error created in another realm (Node's dlopen error under Jest's vm sandbox)", () => {
    // Node core builds the dlopen error outside the test's vm context, so it
    // is not `instanceof` this realm's Error; the check must not rely on that.
    const foreign = runInNewContext(
      "Object.assign(new Error(message), { code: 'ERR_DLOPEN_FAILED' })",
      { message: RAW_ABI_MESSAGE },
    ) as Error;
    expect(foreign instanceof Error).toBe(false);
    nextLoadError = foreign;

    const error = thrownBy(() => openDatabase(":memory:"));

    expect(error.name).toBe("NativeModuleAbiError");
    expect(error.cause).toBe(foreign);
  });

  it("opens normally when the build matches", () => {
    expect(openDatabase(":memory:")).toEqual({ open: true });
  });

  it("rethrows unrelated errors untouched", () => {
    const original = Object.assign(new Error("unable to open database file"), {
      code: "SQLITE_CANTOPEN",
    });
    nextLoadError = original;

    expect(thrownBy(() => openDatabase("/nope/forge.db"))).toBe(original);
  });
});

describe("explainNativeLoadError inside Electron", () => {
  it("names the Electron version and leads with the Electron rebuild", () => {
    const original = dlopenError(RAW_ABI_MESSAGE.replace("115", "145"));

    const error = explainNativeLoadError(original, {
      node: "22.20.0",
      modules: "145",
      electron: "41.10.7",
    });

    expect(error.name).toBe("NativeModuleAbiError");
    expect(error.message).toContain("Electron 41.10.7");
    expect(error.message).toContain("NODE_MODULE_VERSION 145");
    expect(error.message).toMatch(/built for a different runtime/);
    expect(error.message.indexOf("npm run native:electron")).toBeLessThan(
      error.message.indexOf("npm run native:node"),
    );
    expect(error.cause).toBe(original);
  });

  it("on Node below 22.12, tells you to switch to Node 22 with `nvm use` before `npm run native:node`", () => {
    // Rebuilding for Node 20 would only produce a build for a runtime that
    // package.json engines (>=22.12) does not support.
    for (const node of ["20.18.2", "22.11.0"]) {
      const error = explainNativeLoadError(dlopenError(RAW_ABI_MESSAGE), { node, modules: "115" });

      expect(error.message).toContain(`Node.js v${node}`);
      expect(error.message).toMatch(/nvm use[^\n]*Node 22[^\n]*\.nvmrc/);
      expect(error.message.indexOf("nvm use")).toBeGreaterThanOrEqual(0);
      expect(error.message.indexOf("nvm use")).toBeLessThan(error.message.indexOf("npm run native:node"));
    }
  });

  it("does not suggest `nvm use` on Node 22.12+ or inside Electron", () => {
    for (const versions of [
      { node: "22.12.0", modules: "127" },
      { node: "22.22.2", modules: "127" },
      { node: "24.1.0", modules: "137" },
      { node: "22.20.0", modules: "145", electron: "41.10.7" },
    ]) {
      const error = explainNativeLoadError(dlopenError(RAW_ABI_MESSAGE), versions);

      expect(error.name).toBe("NativeModuleAbiError");
      expect(error.message).not.toContain("nvm use");
    }
  });

  it("leads with the Node rebuild under plain Node", () => {
    const error = explainNativeLoadError(dlopenError(RAW_ABI_MESSAGE), {
      node: "20.18.2",
      modules: "115",
    });

    expect(error.message).toContain("Node.js v20.18.2");
    expect(error.message.indexOf("npm run native:node")).toBeLessThan(
      error.message.indexOf("npm run native:electron"),
    );
  });
});
