import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { adoptLegacyDatabase, migratePreviousUserData } from "../userdata-migration.js";

/**
 * The failure this guards against is silent and looks like data loss: a build
 * from before the rename stores its database under the old application name, a
 * renamed build looks under the new one, finds nothing, and opens as a fresh
 * install with no projects. The data is still on disk, but the person has no
 * way to know that.
 */
describe("user data migration across the rename", () => {
  let root: string;

  const makeOldDir = (name: string, files: Record<string, string> = {}) => {
    const dir = path.join(root, name);
    fs.mkdirSync(dir, { recursive: true });
    const contents = {
      "config.json": '{"llmProvider":"meridian"}',
      "feasibilityai.db": "SQLite format 3\u0000real-database-bytes",
      ...files,
    };
    for (const [file, body] of Object.entries(contents)) {
      fs.writeFileSync(path.join(dir, file), body);
    }
    return dir;
  };

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "forge-migration-"));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("carries the database and configuration into a fresh directory", () => {
    const old = makeOldDir("feasibilityai");
    const current = path.join(root, "Forge");

    const result = migratePreviousUserData(current);

    expect(result).toMatchObject({ migrated: true, from: old });
    // Carried under its current name, so a migrated profile and a fresh one
    // look the same.
    expect(fs.readFileSync(path.join(current, "forge.db"), "utf8")).toContain(
      "real-database-bytes"
    );
    expect(fs.existsSync(path.join(current, "feasibilityai.db"))).toBe(false);
    expect(fs.readFileSync(path.join(current, "config.json"), "utf8")).toContain(
      "meridian"
    );
  });

  it("leaves the old directory in place as a fallback", () => {
    const old = makeOldDir("feasibilityai");
    migratePreviousUserData(path.join(root, "Forge"));

    // Copied, not moved: if anything goes wrong later the data is still there.
    expect(fs.existsSync(path.join(old, "feasibilityai.db"))).toBe(true);
    expect(fs.existsSync(path.join(old, "config.json"))).toBe(true);
  });

  it("refuses to touch a directory that already holds a database", () => {
    makeOldDir("feasibilityai");
    const current = path.join(root, "Forge");
    fs.mkdirSync(current, { recursive: true });
    fs.writeFileSync(path.join(current, "forge.db"), "NEWER-DATA");

    const result = migratePreviousUserData(current);

    expect(result).toEqual({
      migrated: false,
      reason: "current user data already present",
    });
    // Overwriting newer data would be worse than the problem being solved.
    expect(fs.readFileSync(path.join(current, "forge.db"), "utf8")).toBe("NEWER-DATA");
  });

  it("refuses to touch a directory that already holds a configuration", () => {
    makeOldDir("feasibilityai");
    const current = path.join(root, "Forge");
    fs.mkdirSync(current, { recursive: true });
    fs.writeFileSync(path.join(current, "config.json"), '{"keep":"me"}');

    expect(migratePreviousUserData(current).migrated).toBe(false);
    expect(fs.readFileSync(path.join(current, "config.json"), "utf8")).toContain(
      "me"
    );
  });

  it("does nothing when there is no previous directory", () => {
    expect(migratePreviousUserData(path.join(root, "Forge"))).toEqual({
      migrated: false,
      reason: "no previous user data found",
    });
  });

  it("ignores a previous directory holding only caches", () => {
    // An old directory can exist with nothing but Electron's caches in it.
    // Copying those between versions is risk without benefit.
    const old = path.join(root, "feasibilityai");
    fs.mkdirSync(path.join(old, "GPUCache"), { recursive: true });
    fs.writeFileSync(path.join(old, "GPUCache", "data"), "cache");

    expect(migratePreviousUserData(path.join(root, "Forge")).migrated).toBe(false);
  });

  it("carries media, exports and the GPU runtime directories", () => {
    const old = makeOldDir("feasibilityai");
    for (const dir of ["media", "exports", "gpu-runtime"]) {
      fs.mkdirSync(path.join(old, dir), { recursive: true });
      fs.writeFileSync(path.join(old, dir, "item"), dir);
    }
    const current = path.join(root, "Forge");

    const result = migratePreviousUserData(current);

    expect(result.migrated).toBe(true);
    for (const dir of ["media", "exports", "gpu-runtime"]) {
      expect(fs.readFileSync(path.join(current, dir, "item"), "utf8")).toBe(dir);
    }
  });

  it("does not copy Electron's caches", () => {
    const old = makeOldDir("feasibilityai");
    fs.mkdirSync(path.join(old, "GPUCache"), { recursive: true });
    fs.writeFileSync(path.join(old, "GPUCache", "data"), "cache");
    const current = path.join(root, "Forge");

    migratePreviousUserData(current);

    expect(fs.existsSync(path.join(current, "GPUCache"))).toBe(false);
  });

  it("also finds the capitalised historical directory name", () => {
    const old = makeOldDir("FeasibilityAI");
    const current = path.join(root, "Forge");

    expect(migratePreviousUserData(current)).toMatchObject({
      migrated: true,
      from: old,
    });
  });

  it("never treats the current directory as its own source", () => {
    // Guards against a same-name lookup copying a directory onto itself.
    const current = makeOldDir("feasibilityai");
    const result = migratePreviousUserData(current);
    expect(result.migrated).toBe(false);
  });

  it("finds a scoped development profile under the old scope", () => {
    // A development run and the browser version name their directory after the
    // package, which moved from @feasibilityai/<name> to @forge/<name>.
    const old = makeOldDir(path.join("@feasibilityai", "desktop-main"));
    const current = path.join(root, "@forge", "desktop-main");

    const result = migratePreviousUserData(current);

    expect(result).toMatchObject({ migrated: true, from: old });
    expect(fs.existsSync(path.join(current, "forge.db"))).toBe(true);
  });

  it("carries the journal files under the new name with the database", () => {
    // SQLite finds its write-ahead log by name. A log left under the old name
    // would silently drop whatever had not been checkpointed.
    const old = makeOldDir("feasibilityai", {
      "feasibilityai.db-wal": "wal-bytes",
      "feasibilityai.db-shm": "shm-bytes",
    });
    const current = path.join(root, "Forge");

    expect(migratePreviousUserData(current)).toMatchObject({ migrated: true, from: old });
    expect(fs.readFileSync(path.join(current, "forge.db-wal"), "utf8")).toBe("wal-bytes");
    expect(fs.readFileSync(path.join(current, "forge.db-shm"), "utf8")).toBe("shm-bytes");
  });
});

describe("a profile already in place but holding the old database name", () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "forge-adopt-"));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("renames the database and its journal together", () => {
    fs.writeFileSync(path.join(dir, "feasibilityai.db"), "data");
    fs.writeFileSync(path.join(dir, "feasibilityai.db-wal"), "wal");

    expect(adoptLegacyDatabase(dir)).toBe(true);

    expect(fs.readFileSync(path.join(dir, "forge.db"), "utf8")).toBe("data");
    expect(fs.readFileSync(path.join(dir, "forge.db-wal"), "utf8")).toBe("wal");
    expect(fs.existsSync(path.join(dir, "feasibilityai.db"))).toBe(false);
    expect(fs.existsSync(path.join(dir, "feasibilityai.db-wal"))).toBe(false);
  });

  it("never replaces a database that already has the current name", () => {
    fs.writeFileSync(path.join(dir, "feasibilityai.db"), "old");
    fs.writeFileSync(path.join(dir, "forge.db"), "current");

    expect(adoptLegacyDatabase(dir)).toBe(false);
    expect(fs.readFileSync(path.join(dir, "forge.db"), "utf8")).toBe("current");
    expect(fs.readFileSync(path.join(dir, "feasibilityai.db"), "utf8")).toBe("old");
  });

  it("does nothing in a fresh profile", () => {
    expect(adoptLegacyDatabase(dir)).toBe(false);
    expect(fs.readdirSync(dir)).toEqual([]);
  });
});
