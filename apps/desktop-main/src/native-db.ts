import Database from "better-sqlite3";

/**
 * Open a better-sqlite3 database, turning a native-module ABI mismatch into
 * an error that says what to run.
 *
 * better-sqlite3's compiled binary works with one runtime ABI at a time, and
 * Electron, Node 22 and Node 20 each need their own build. The binary is
 * loaded lazily inside the Database constructor, so a mismatch surfaces here
 * as a raw dlopen "NODE_MODULE_VERSION" error that never mentions this
 * repo's `native:electron` / `native:node` scripts. The original error is
 * kept as `cause`.
 */
export const openDatabase = (filename: string, options?: Database.Options): Database.Database => {
  try {
    return new Database(filename, options);
  } catch (error) {
    throw explainNativeLoadError(error);
  }
};

export class NativeModuleAbiError extends Error {
  constructor(message: string, options: { cause: unknown }) {
    super(message, options);
    this.name = "NativeModuleAbiError";
  }
}

const ABI_MISMATCH = /NODE_MODULE_VERSION \d+|did not self-register/;

// Duck-typed rather than `instanceof Error`: Node builds the dlopen error in
// its own realm, so under Jest's vm sandbox (and across Electron contexts)
// it is not an instance of the caller's Error.
const isAbiMismatch = (error: unknown): error is Error =>
  typeof error === "object" &&
  error !== null &&
  typeof (error as { message?: unknown }).message === "string" &&
  ABI_MISMATCH.test((error as Error).message);

// Matches package.json "engines": { "node": ">=22.12" }.
const isBelowSupportedNode = (node: string | undefined): boolean => {
  const [major, minor] = (node ?? "").split(".").map(Number);
  if (!Number.isFinite(major) || !Number.isFinite(minor)) return false;
  return major < 22 || (major === 22 && minor < 12);
};

/**
 * Return an actionable NativeModuleAbiError for an ABI mismatch, or the
 * error itself unchanged for anything else. `versions` defaults to the
 * running process and exists so the Electron wording can be tested under Node.
 */
export const explainNativeLoadError = (
  error: unknown,
  versions: Partial<NodeJS.ProcessVersions> = process.versions,
): Error => {
  if (!isAbiMismatch(error)) return error as Error;

  const inElectron = Boolean(versions.electron);
  const runtime = inElectron ? `Electron ${versions.electron}` : `Node.js v${versions.node}`;
  // Node's message reads "compiled against ... NODE_MODULE_VERSION <built>. This version ... requires ...".
  const builtFor = /compiled against[\s\S]*?NODE_MODULE_VERSION (\d+)/.exec(error.message)?.[1];

  const forApp = "npm run native:electron   (before running the app: npm run dev / npm run dist)";
  const forTests = "npm run native:node       (before running tests: npm run test:main)";
  // Below the supported Node (package.json engines), rebuilding would only
  // produce a build for an unsupported runtime: switch Node first.
  const switchNode = "nvm use                   (switch to Node 22, per .nvmrc; this repo needs Node >= 22.12)";
  const fixes = inElectron
    ? [forApp, forTests]
    : [...(isBelowSupportedNode(versions.node) ? [switchNode] : []), forTests, forApp];

  const message = [
    `better-sqlite3's native module was built for a different runtime ` +
      `(${builtFor ? `built for NODE_MODULE_VERSION ${builtFor}` : "ABI mismatch"}) ` +
      `than the one running now: ${runtime}, NODE_MODULE_VERSION ${versions.modules}.`,
    `Rebuild it for the runtime you are about to use, from the repo root:`,
    ...fixes.map((fix) => `  ${fix}`),
    `Original error: ${error.message}`,
  ].join("\n");

  return new NativeModuleAbiError(message, { cause: error });
};
