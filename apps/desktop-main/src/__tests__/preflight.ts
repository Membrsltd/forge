/**
 * Jest globalSetup for test:main: load better-sqlite3 once before any suite.
 *
 * better-sqlite3's binary is built for one runtime ABI at a time. On the
 * wrong runtime (Node 20, or an Electron build left in place by
 * `npm run native:electron`) the database suites would each fail with a
 * cryptic "Module did not self-register" / NODE_MODULE_VERSION error. This
 * stops the run first, once, with the fix (`nvm use` / `npm run native:node`).
 */
import Database from "better-sqlite3";

// Jest loads globalSetup outside its module registry, so jest.config's
// moduleNameMapper (".js" -> source) does not apply and "../native-db.js"
// would not resolve. Require the TypeScript source extensionless instead.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { explainNativeLoadError } = require("../native-db") as typeof import("../native-db.js");

export const loadInMemory = (): void => {
  new Database(":memory:").close();
};

export const preflightNativeSqlite = (
  load: () => void = loadInMemory,
  versions: Partial<NodeJS.ProcessVersions> = process.versions,
): void => {
  try {
    load();
  } catch (error) {
    throw explainNativeLoadError(error, versions);
  }
};

export default function globalSetup(): void {
  preflightNativeSqlite();
}
