/**
 * SECURITY.md's advisories table against `npm audit`.
 *
 * `npm audit` needs the npm registry, and its answer changes as advisories are
 * published, so the test reads a saved copy of its JSON output
 * (fixtures/npm-audit-2026-12-17.json, unedited), and of `npm audit --omit=dev
 * --json` (fixtures/npm-audit-omit-dev-2026-12-17.json), which says what ships.
 * Rerun both, replace the fixtures and update SECURITY.md together.
 */
import fs from "node:fs";
import path from "node:path";

const repoRoot = path.resolve(__dirname, "..", "..", "..", "..");
type Via = string | { url: string; severity: string };
type Audit = {
  metadata: { vulnerabilities: Record<string, number> };
  vulnerabilities: Record<string, { severity: string; isDirect: boolean; range: string; via: Via[]; fixAvailable: unknown }>;
};
const audit = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "npm-audit-2026-12-17.json"), "utf8")) as Audit;
const prodAudit = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "npm-audit-omit-dev-2026-12-17.json"), "utf8")) as Audit;
/** Electron is a devDependency to npm, but it is the runtime electron-builder packages into the app. */
const RUNTIME_DEV_DEPENDENCIES = new Set(["electron"]);
const fixText = (fix: unknown) =>
  fix === true
    ? "`npm audit fix`"
    : fix === false
      ? "none"
      : `\`${(fix as { name: string; version: string }).name}@${(fix as { version: string }).version}\``;
/** The cells after the range: via | npm's fix | ships | status. */
const cellsOf = (rest: string) => rest.split(" | ").map((cell) => cell.trim());
const security = fs.readFileSync(path.join(repoRoot, "SECURITY.md"), "utf8");
const advisories = security.slice(security.indexOf("## Known advisories"), security.indexOf("## Reporting a vulnerability"));
const rows = new Map(
  [...advisories.matchAll(/^\| `([^`]+)` \| (\w+) \| (yes|no) \| `([^`]+)` \|(.*)\|$/gm)].map((m) => [m[1], { severity: m[2], direct: m[3], range: m[4], rest: m[5] }])
);

describe("SECURITY.md matches npm audit (SR-06)", () => {
  it("states npm's totals", () => {
    const { total, high, moderate } = audit.metadata.vulnerabilities;
    expect(advisories.replace(/\s+/g, " ")).toContain(`${total} vulnerabilities (${moderate} moderate, ${high} high)`);
  });

  it("has one row per vulnerable package, and no other", () => {
    expect([...rows.keys()].sort()).toEqual(Object.keys(audit.vulnerabilities).sort());
  });

  it.each(Object.entries(audit.vulnerabilities))("the %s row has npm's severity, direct flag and range", (name, v) => {
    expect(rows.get(name)).toMatchObject({ severity: v.severity, direct: v.isDirect ? "yes" : "no", range: v.range });
  });

  it("names every advisory npm reports, with its own severity, in its package's row", () => {
    for (const [name, v] of Object.entries(audit.vulnerabilities)) {
      for (const via of v.via) {
        if (typeof via === "string") continue;
        expect(rows.get(name)?.rest).toContain(`[${via.url.split("/").pop()}](${via.url}) (${via.severity})`);
      }
    }
  });

  it("gives npm's proposed fix in every row", () => {
    for (const [name, v] of Object.entries(audit.vulnerabilities)) {
      const fixCell = cellsOf(rows.get(name)?.rest ?? "")[1] ?? "";
      expect({ name, fix: fixCell.includes(fixText(v.fixAvailable)) }).toEqual({ name, fix: true });
    }
  });

  it("marks a row runtime-shipped exactly when npm audit --omit=dev lists it, or it is the Electron runtime", () => {
    const shipped = new Set([...Object.keys(prodAudit.vulnerabilities), ...RUNTIME_DEV_DEPENDENCIES]);
    for (const name of rows.keys()) {
      const ships = cellsOf(rows.get(name)?.rest ?? "")[2] ?? "";
      expect({ name, ships: ships.split(" ")[0] }).toEqual({ name, ships: shipped.has(name) ? "runtime-shipped" : "build-only" });
    }
  });

  it("states the --omit=dev totals", () => {
    const { total } = prodAudit.metadata.vulnerabilities;
    expect(advisories.replace(/\s+/g, " ")).toContain(`\`npm audit --omit=dev\` reports ${total}`);
  });

  it("gives every row a status", () => {
    for (const [name, row] of rows) expect({ name, status: row.rest.trim().split("|").pop()?.trim() }).toEqual({ name, status: expect.stringMatching(/^(\*\*)?(Open|Accepted|Fixed)/) });
  });

  it("the installed Electron is the one the Electron row and SR-76 describe (positive control)", () => {
    const installed = JSON.parse(fs.readFileSync(path.join(repoRoot, "node_modules", "electron", "package.json"), "utf8")).version;
    expect(installed).toBe("41.10.7");
    expect(rows.get("electron")?.rest).toContain("SR-76");
  });
});

/**
 * GHSA-rfgr-cjwv-66j6 (semver ReDoS in range parsing) affects `<=5.7.2 || 6.0.0 - 6.3.1 || 7.0.0 - 7.8.5`.
 * `npm audit fix` moves every copy to the patched release of its own major, and the
 * `semver@~7.7.3` override moves the copy app-builder-lib pins to 7.8.6 (SR-77).
 */
describe("semver ReDoS GHSA-rfgr-cjwv-66j6 is fixed in the lockfile (SR-77)", () => {
  const lock = JSON.parse(fs.readFileSync(path.join(repoRoot, "package-lock.json"), "utf8")) as {
    packages: Record<string, { version?: string; dev?: boolean }>;
  };
  const copies = Object.entries(lock.packages)
    .filter(([where]) => where === "node_modules/semver" || where.endsWith("/node_modules/semver"))
    .map(([where, entry]) => ({ where, version: entry.version ?? "", shipped: !entry.dev }));
  const parts = (version: string) => version.split(".").map((n) => Number.parseInt(n, 10));
  const vulnerable = (version: string) => {
    const [major, minor, patch] = parts(version);
    const atMost = (a: number, b: number, c: number) => minor < b || (minor === b && patch <= c) ? major === a : false;
    return major < 5 || atMost(5, 7, 2) || atMost(6, 3, 1) || atMost(7, 8, 5);
  };

  it("has no copy of semver inside the vulnerable range", () => {
    expect(copies.length).toBeGreaterThan(0);
    expect(copies.filter((c) => vulnerable(c.version))).toEqual([]);
  });

  it("patches the copies that ship (node-abi's in the app, fastify's in the web adapter)", () => {
    const shipped = copies.filter((c) => c.shipped).map((c) => c.where).sort();
    expect(shipped).toEqual(["node_modules/fastify/node_modules/semver", "node_modules/node-abi/node_modules/semver"]);
    for (const c of copies.filter((copy) => copy.shipped)) expect({ where: c.where, vulnerable: vulnerable(c.version) }).toEqual({ where: c.where, vulnerable: false });
  });

  it("installed node_modules agree with the lockfile for every semver copy", () => {
    for (const c of copies) {
      const installed = JSON.parse(fs.readFileSync(path.join(repoRoot, c.where, "package.json"), "utf8")).version;
      expect({ where: c.where, installed }).toEqual({ where: c.where, installed: c.version });
    }
  });

  it("overrides only app-builder-lib's ~7.7.3 pin, to a patched 7.x release", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8")) as { overrides?: Record<string, unknown> };
    const target = pkg.overrides?.["semver@~7.7.3"];
    expect(typeof target).toBe("string");
    expect(vulnerable(String(target))).toBe(false);
    expect(parts(String(target))[0]).toBe(7);
    expect(Object.keys(pkg.overrides ?? {}).filter((k) => k === "semver" || k.startsWith("semver@"))).toEqual(["semver@~7.7.3"]);
  });

  it("SECURITY.md no longer lists semver, and SR-77 records it Fixed", () => {
    expect(rows.has("semver")).toBe(false);
    const review = fs.readFileSync(path.join(repoRoot, "SECURITY_REVIEW.md"), "utf8");
    const sr77 = review.split("\n").find((line) => line.startsWith("| SR-77 |")) ?? "";
    expect(sr77).toContain("GHSA-rfgr-cjwv-66j6");
    expect(sr77).toContain("semver ReDoS GHSA-rfgr-cjwv-66j6 is fixed in the lockfile (SR-77)");
  });
});

/** Each Status cell names the finding that decides it, and says nothing the other cells contradict. */
describe("SECURITY.md's Status cells cite the right finding (SR-76, SR-80)", () => {
  const review = fs.readFileSync(path.join(repoRoot, "SECURITY_REVIEW.md"), "utf8");
  const findingStatus = (id: string) => {
    const line = review.split("\n").find((l) => l.startsWith(`| ${id} |`)) ?? "";
    return line.replace(/\s*\|\s*$/, "").split(" | ").pop() ?? "";
  };
  const statusOf = (name: string) => cellsOf(rows.get(name)?.rest ?? "")[3] ?? "";
  const shipsOf = (name: string) => cellsOf(rows.get(name)?.rest ?? "")[2] ?? "";
  const fixOf = (name: string) => cellsOf(rows.get(name)?.rest ?? "")[1] ?? "";

  it("build-only rows cite SR-80 and no other finding; none cites SR-77", () => {
    for (const name of rows.keys()) {
      const ids: string[] = statusOf(name).match(/SR-\d+/g) ?? [];
      if (shipsOf(name).startsWith("build-only")) expect({ name, ids }).toEqual({ name, ids: ["SR-80"] });
      expect({ name, citesSR77: ids.includes("SR-77") }).toEqual({ name, citesSR77: false });
    }
  });

  it("the Electron row cites SR-76", () => {
    expect(statusOf("electron").match(/SR-\d+/g)).toEqual(["SR-76"]);
  });

  it("a cited finding exists in SECURITY_REVIEW.md with the same outcome", () => {
    for (const name of rows.keys()) {
      const ids: string[] = statusOf(name).match(/SR-\d+/g) ?? [];
      for (const id of ids) {
        const outcome = /\bOpen\b/.test(statusOf(name)) ? "Open" : "Accepted";
        expect({ name, id, finding: findingStatus(id).startsWith(outcome) }).toEqual({ name, id, finding: true });
      }
    }
  });

  it("no Status cell names semver, which npm no longer reports", () => {
    for (const name of rows.keys()) expect({ name, semver: statusOf(name).includes("semver") }).toEqual({ name, semver: false });
  });

  it("a row whose only proposed fix is `npm audit fix` does not call it a downgrade", () => {
    for (const name of rows.keys()) {
      if (fixOf(name).includes("(breaking)")) continue;
      expect({ name, downgrade: /downgrade/i.test(statusOf(name)) }).toEqual({ name, downgrade: false });
    }
  });
});

/**
 * npm's audit answer for the jest chain varies between runs on the same lockfile.
 * fixtures/npm-audit-2026-12-17-variants.json holds two unedited `npm audit --json` runs from
 * 2026-12-17 that differ from the main fixture: one gives ts-jest the range `>=20.0.0` and
 * proposes jest@19.0.2 and ts-jest@19.0.14, the other proposes ts-jest@29.1.2.
 */
describe("SECURITY.md covers every answer npm gave across runs (SR-06)", () => {
  const variants = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "npm-audit-2026-12-17-variants.json"), "utf8")) as Audit[];
  const review = fs.readFileSync(path.join(repoRoot, "SECURITY_REVIEW.md"), "utf8").replace(/\s+/g, " ");
  const flat = advisories.replace(/\s+/g, " ");

  it("the saved variant runs are the same packages and totals as the main run", () => {
    for (const run of variants) {
      expect(Object.keys(run.vulnerabilities).sort()).toEqual(Object.keys(audit.vulnerabilities).sort());
      expect(run.metadata.vulnerabilities).toEqual(audit.metadata.vulnerabilities);
    }
  });

  it("every fix a variant run proposes appears in its package's fix cell", () => {
    for (const run of variants) {
      for (const [name, v] of Object.entries(run.vulnerabilities)) {
        const fixCell = cellsOf(rows.get(name)?.rest ?? "")[1] ?? "";
        expect({ name, fix: fixText(v.fixAvailable), listed: fixCell.includes(fixText(v.fixAvailable)) }).toEqual({
          name,
          fix: fixText(v.fixAvailable),
          listed: true,
        });
      }
    }
  });

  it("the variant runs include the answers the docs must cover (jest@19.0.2, ts-jest@19.0.14, ts-jest@29.1.2)", () => {
    const seen = new Set(variants.flatMap((run) => Object.values(run.vulnerabilities).map((v) => fixText(v.fixAvailable))));
    for (const fix of ["`jest@19.0.2`", "`ts-jest@19.0.14`", "`ts-jest@29.1.2`"]) expect(seen).toContain(fix);
  });

  it("both docs say the ts-jest range varies between >=25.10.0-alpha.1 and >=20.0.0", () => {
    const ranges = new Set([audit, ...variants].map((run) => run.vulnerabilities["ts-jest"].range));
    expect([...ranges].sort()).toEqual([">=20.0.0", ">=25.10.0-alpha.1"]);
    const phrase = "`>=25.10.0-alpha.1` or `>=20.0.0`";
    expect(cellsOf(rows.get("ts-jest")?.rest ?? "")[3] ?? "").toContain(phrase);
    expect(flat).toContain(phrase);
    expect(review).toContain(phrase);
  });

  it("neither doc claims the range was the same on every run", () => {
    for (const [doc, text] of [["SECURITY.md", flat], ["SECURITY_REVIEW.md", review]] as const) {
      expect({ doc, claim: /range[^.]*same on every run/i.test(text) }).toEqual({ doc, claim: false });
    }
  });
});

/**
 * What `npm audit fix` and `npm audit fix --force` really do, from their saved output on 2026-12-17:
 * fixtures/npm-audit-fix-dry-run-2026-12-17.txt and npm-audit-fix-force-dry-run-2026-12-17.txt are
 * `--dry-run --ignore-scripts` output, unedited; npm-audit-after-force-2026-12-17.json is
 * `npm audit --json` after `npm audit fix --force --package-lock-only --ignore-scripts` in a copy.
 */
describe("the docs describe npm audit fix and --force as npm ran them (SR-06, SR-80)", () => {
  const fixture = (name: string) => fs.readFileSync(path.join(__dirname, "fixtures", name), "utf8");
  const dry = fixture("npm-audit-fix-dry-run-2026-12-17.txt");
  const force = fixture("npm-audit-fix-force-dry-run-2026-12-17.txt");
  const afterForce = JSON.parse(fixture("npm-audit-after-force-2026-12-17.json")) as Audit;
  const flat = (text: string) => text.replace(/\s+/g, " ");
  const docs = [
    ["SECURITY.md", flat(advisories)],
    ["SECURITY_REVIEW.md", flat(fs.readFileSync(path.join(repoRoot, "SECURITY_REVIEW.md"), "utf8"))],
  ] as const;
  const plan = (pkg: string) => ({
    added: force.match(new RegExp(`^add ${pkg} (\\S+)$`, "m"))?.[1],
    removed: force.match(new RegExp(`^remove ${pkg} (\\S+)$`, "m"))?.[1],
  });

  it("gives the dry run's own add count, and changes nothing", () => {
    const adds = (dry.match(/^add /gm) ?? []).length;
    expect((dry.match(/^change /gm) ?? []).length).toBe(0);
    expect(dry).toContain(`added ${adds} packages`);
    for (const [doc, text] of docs) {
      expect({ doc, count: text.includes(`${adds} \`add\` lines`) }).toEqual({ doc, count: true });
      expect({ doc, wrong: text.includes(`${adds + 1} \`add\` lines`) }).toEqual({ doc, wrong: false });
    }
  });

  it("says --force replaces jest and ts-jest with older releases", () => {
    const jest = plan("jest");
    const tsJest = plan("ts-jest");
    expect(jest).toEqual({ added: "25.0.0", removed: "29.7.0" });
    expect(tsJest.removed).toBe("29.4.15");
    expect(Number(tsJest.added?.split(".")[0])).toBeLessThan(29);
    for (const [doc, text] of docs) {
      expect({ doc, jest: text.includes("`jest` 29.7.0 with 25.0.0") }).toEqual({ doc, jest: true });
      expect({ doc, tsJest: text.includes("`ts-jest` 29.4.15 with an older release") }).toEqual({ doc, tsJest: true });
      expect({ doc, wrong: /downgrades neither/.test(text) }).toEqual({ doc, wrong: false });
    }
  });

  it("gives the audit after applying --force", () => {
    const { total, moderate, high, critical } = afterForce.metadata.vulnerabilities as Record<string, number>;
    const phrase = `${total} vulnerabilities (${moderate} moderate, ${high} high, ${critical} critical)`;
    expect(phrase).toBe("47 vulnerabilities (34 moderate, 11 high, 2 critical)");
    for (const [doc, text] of docs) expect({ doc, after: text.includes(phrase) }).toEqual({ doc, after: true });
  });

  it("says npm audit fix moved every other vulnerable copy of semver (13)", () => {
    expect(flat(advisories)).toContain("every other vulnerable copy (13)");
  });

  it("marks SR-06's 31 packages and 12 advisories as before the semver fix", () => {
    const sr06 = fs.readFileSync(path.join(repoRoot, "SECURITY_REVIEW.md"), "utf8").split("\n").find((l) => l.startsWith("| SR-06 |")) ?? "";
    expect(sr06).toContain("31 of 31 packages and 12 of 12 advisories match, before the `semver` fix");
  });
});
