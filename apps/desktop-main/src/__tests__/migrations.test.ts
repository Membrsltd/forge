import Database from "better-sqlite3";
import { applyMigrationsForTest, CURRENT_SCHEMA_VERSION } from "../db.js";

describe("database migrations", () => {
  it("creates schema at current version", () => {
    const db = new Database(":memory:");
    applyMigrationsForTest(db);
    const version = db.pragma("user_version", { simple: true }) as number;
    expect(version).toBe(CURRENT_SCHEMA_VERSION);
  });
});
