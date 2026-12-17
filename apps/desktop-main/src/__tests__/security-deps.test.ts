/**
 * SECURITY.md's advisories table against `npm audit`.
 *
 * `npm audit` needs the npm registry, and its answer changes as advisories are
 * published, so the test reads a saved copy of its JSON output
 * (fixtures/npm-audit-2026-12-17.json, unedited). Rerun `npm audit --json`,
 * replace the fixture and update SECURITY.md together.
 */
import fs from "node:fs";
import path from "node:path";

const repoRoot = path.resolve(__dirname, "..", "..", "..", "..");
type Via = string | { url: string; severity: string };
type Audit = {
  metadata: { vulnerabilities: Record<string, number> };
  vulnerabilities: Record<string, { severity: string; isDirect: boolean; range: string; via: Via[] }>;
};
const audit = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "npm-audit-2026-12-17.json"), "utf8")) as Audit;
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

  it("gives every row a status", () => {
    for (const [name, row] of rows) expect({ name, status: row.rest.trim().split("|").pop()?.trim() }).toEqual({ name, status: expect.stringMatching(/^(\*\*)?(Open|Accepted|Fixed)/) });
  });

  it("the installed Electron is the one the Electron row and SR-76 describe (positive control)", () => {
    const installed = JSON.parse(fs.readFileSync(path.join(repoRoot, "node_modules", "electron", "package.json"), "utf8")).version;
    expect(installed).toBe("41.10.7");
    expect(rows.get("electron")?.rest).toContain("SR-76");
  });
});
