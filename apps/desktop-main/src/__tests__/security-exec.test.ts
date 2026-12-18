/**
 * Command execution: attack payloads against every place the main process
 * starts a program or opens an external URL, through the real handlers in
 * ipc.ts and the real launch helpers, with a temporary profile and Electron
 * stubbed.
 *
 * Nothing real runs. `openscad` and `nano-banana` are stub scripts placed first
 * on PATH (and NANO_BANANA_BIN), which only record what they were given. The
 * LLM is mocked so the "generated" OpenSCAD source is whatever the test (the
 * attacker) chooses, which is what a compromised renderer gets by writing the
 * parsed idea or pointing the LLM address at its own server.
 *
 * SR-58: renderer-chosen OpenSCAD source ran with file-reading statements, and
 *   spawnSync with no timeout could freeze the main process.
 * SR-09: the Gemini key went on the nano-banana command line.
 * SR-59: nanoBananaModel starting with "-" was passed where an option is read.
 * SR-29: PowerShell Expand-Archive got paths inside single quotes unescaped.
 * SR-61: NODE_OPTIONS gained another --dns-result-order on every settings read.
 * SR-64: openExternal only for http(s) (positive control, now a shared check).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "forge-sec-exec-"));
const handlers: Record<string, (event: unknown, ...args: any[]) => any> = {};

jest.mock("electron", () => {
  const p = require("node:path");
  const root = (globalThis as any).__forgeSecExecRoot as string;
  return {
    __esModule: true,
    app: {
      getPath: (name: string) => p.join(root, name),
      getAppPath: () => root,
      getVersion: () => "0.0.0",
      isPackaged: false,
      getGPUInfo: async () => ({}),
    },
    ipcMain: { handle: (channel: string, fn: any) => ((globalThis as any).__forgeSecExecHandlers[channel] = fn) },
    BrowserWindow: class {
      static getAllWindows() {
        return [];
      }
      static getFocusedWindow() {
        return null;
      }
      constructor() {
        throw new Error("no windows in this test");
      }
    },
    dialog: {},
    shell: { openExternal: async () => undefined, showItemInFolder: () => undefined },
    safeStorage: {
      isEncryptionAvailable: () => false,
      encryptString: (text: string) => Buffer.from(text),
      decryptString: (data: Buffer) => data.toString(),
    },
  };
});

// The "LLM" returns the attacker's OpenSCAD source.
jest.mock("../integrations/llm.js", () => ({
  ...jest.requireActual("../integrations/llm.js"),
  resolveLlm: () => ({ provider: "openai", apiKey: "not-a-real-key", model: "test" }),
  createLLMClient: () => ({ chat: async () => (globalThis as any).__forgeSecExecScad as string }),
}));

(globalThis as any).__forgeSecExecRoot = tmp;
(globalThis as any).__forgeSecExecHandlers = handlers;
const setScad = (source: string) => ((globalThis as any).__forgeSecExecScad = source);

// ---------------------------------------------------------------------------
// Stub programs, first on PATH, before any module loads.
const stubBin = path.join(tmp, "stub-bin");
const openscadLog = path.join(tmp, "openscad.log");
// One line per OpenSCAD run (not --version): its working folder and how many entries it held.
const openscadCwdLog = path.join(tmp, "openscad-cwd.log");
const nanoLog = path.join(tmp, "nano.log");
const shellMarker = path.join(tmp, "shell-metacharacters-ran");
fs.mkdirSync(stubBin, { recursive: true });
fs.writeFileSync(
  path.join(stubBin, "openscad"),
  `#!/bin/sh
if [ "$1" = "--version" ]; then echo "OpenSCAD version 2021.01 (stub)"; exit 0; fi
echo "$(pwd -P) $(ls -A | wc -l)" >> "${openscadCwdLog}"
for last; do :; done
out=""; prev=""
for a in "$@"; do if [ "$prev" = "-o" ]; then out="$a"; fi; prev="$a"; done
{ echo "ARGS $*"; echo "---SCAD---"; cat "$last"; echo; echo "---END---"; } >> "${openscadLog}"
if grep -q SLEEP_FOREVER "$last"; then exec sleep 30; fi
printf 'solid stub\\nendsolid stub\\n' > "$out"
exit 0
`,
  { mode: 0o755 }
);
const nanoStub = path.join(stubBin, "nano-banana-stub");
fs.writeFileSync(
  nanoStub,
  `#!/bin/sh
{ printf 'ENV_GEMINI=%s\\n' "$GEMINI_API_KEY"; for a in "$@"; do printf 'ARG=%s\\n' "$a"; done; echo END; } >> "${nanoLog}"
exit 1
`,
  { mode: 0o755 }
);
const previousPath = process.env.PATH;
const previousNanoBin = process.env.NANO_BANANA_BIN;
const previousNodeOptions = process.env.NODE_OPTIONS;
process.env.PATH = `${stubBin}:${previousPath ?? ""}`;
process.env.NANO_BANANA_BIN = nanoStub;

const call = (channel: string, ...args: any[]) =>
  Promise.resolve().then(() => handlers[channel]({ sender: { isDestroyed: () => true, send: () => undefined } }, ...args));

// exec-guards.ts is the shared module this item adds. Loaded lazily, so a test
// that needs it fails on its own while the rest still run.
const guardsPath = "../exec-guards.js";
const guards = () => require(guardsPath);

let envModule: typeof import("../env.js");
let projectId = "";
let jobId = "";

const openscadRuns = () => {
  if (!fs.existsSync(openscadLog)) return [] as Array<{ args: string; scad: string }>;
  return fs
    .readFileSync(openscadLog, "utf8")
    .split("---END---")
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .map((chunk) => {
      const [head, ...rest] = chunk.split("---SCAD---");
      return { args: head.replace(/^ARGS /, "").trim(), scad: rest.join("---SCAD---").trim() };
    });
};

const nanoRuns = () => {
  if (!fs.existsSync(nanoLog)) return [] as Array<{ env: string; args: string[] }>;
  return fs
    .readFileSync(nanoLog, "utf8")
    .split("END\n")
    .filter((chunk) => chunk.trim())
    .map((chunk) => {
      const lines = chunk.split("\n").filter(Boolean);
      return {
        env: (lines.find((line) => line.startsWith("ENV_GEMINI=")) ?? "").slice("ENV_GEMINI=".length),
        args: lines.filter((line) => line.startsWith("ARG=")).map((line) => line.slice(4)),
      };
    });
};

beforeAll(async () => {
  for (const dir of ["userData", "documents", "temp"]) fs.mkdirSync(path.join(tmp, dir), { recursive: true });
  envModule = await import("../env.js");
  const { createDatabase, createJob } = await import("../db.js");
  const { registerIpcHandlers } = await import("../ipc.js");
  const db = createDatabase();
  registerIpcHandlers(db, { onAnalysisStatus: () => undefined });
  await call("config:save", { useMockAgents: true, imageProvider: "openai" });
  const project = await call("project:create", "Exec");
  projectId = project.id;
  jobId = createJob(db, projectId, []).id;
  await call("parsed:save", projectId, {
    title: "Bike bracket",
    summary: "A 40 x 20 x 10 mm bracket.",
    constraints: ["40 mm wide"],
    assumptions: [],
    targetUsers: [],
    environment: [],
    risks: [],
  });
}, 60_000);

afterAll(() => {
  process.env.PATH = previousPath;
  if (previousNanoBin === undefined) delete process.env.NANO_BANANA_BIN;
  else process.env.NANO_BANANA_BIN = previousNanoBin;
  if (previousNodeOptions === undefined) delete process.env.NODE_OPTIONS;
  else process.env.NODE_OPTIONS = previousNodeOptions;
  fs.rmSync(tmp, { recursive: true, force: true });
});

beforeEach(() => {
  fs.rmSync(openscadLog, { force: true });
  fs.rmSync(openscadCwdLog, { force: true });
  fs.rmSync(nanoLog, { force: true });
});

describe("OpenSCAD runs only source that reads no files, with a time limit (SR-58)", () => {
  const FILE_READS: Array<[string, string]> = [
    ["import()", 'import("/etc/passwd");'],
    ["import() with spaces", 'cube(1);\nimport ( "../../../.ssh/id_rsa.stl" );'],
    ["surface()", 'surface(file = "/home/someone/.config/secrets.dat", center = true);'],
    ["include <>", "include </etc/passwd>\ncube(1);"],
    ["use <>", "use <../../../../home/someone/notes.scad>\ncube(1);"],
    ["include after a comment", "/* bracket */ include<~/.bashrc>"],
    // OpenSCAD's lexer allows any whitespace or ">" between include/use and "<".
    ["include with > before <", "include></etc/passwd>\ncube(1);"],
    ["use with >> before <", "use>></tmp/x.scad>\ncube(1);"],
    ["include with tab and > before <", "include\t> </etc/passwd>\ncube(1);"],
    // Every import variant, with or without spaces before "(".
    ["import_stl()", 'import_stl("/home/someone/secret.stl");'],
    ["import_off()", 'import_off ("/home/someone/secret.off");'],
    ["import_dxf()", 'import_dxf("/home/someone/secret.dxf");'],
    // dxf_ functions and the file= argument of the extrusions read DXF files.
    ["dxf_dim()", 'x = dxf_dim(file = "/home/someone/secret.dxf", name = "a");\ncube(x);'],
    ["dxf_cross()", 'x = dxf_cross(file="/home/someone/secret.dxf");\ncube(1);'],
    ["linear_extrude(file=)", 'linear_extrude(height = 1, file = "/home/someone/secret.dxf");'],
    ["rotate_extrude(file=)", 'rotate_extrude(file="/home/someone/secret.dxf");'],
    // The first unnamed parameter of both extrusions is `file`: OpenSCAD 2021.01
    // reads a DXF from a string there (run on the installed OpenSCAD: all three
    // produced the DXF's geometry with the "reading files in …_extrude" warning).
    ["linear_extrude(\"<path>\", …)", 'linear_extrude("/tmp/a.dxf", height=3);'],
    ["linear_extrude(<string variable>, …)", 'f="/tmp/a.dxf"; linear_extrude(f, height=3);'],
    ["rotate_extrude(\"<path>\")", 'rotate_extrude("/tmp/a.dxf");'],
    ["linear_extrude with spaces and a newline", 'linear_extrude (\n  "/tmp/a.dxf" , height = 3);'],
    ["a string variable set from another", 'a = "/tmp/a.dxf";\nb = a;\nlinear_extrude(b, height = 3);'],
    ["a string built with str()", 'linear_extrude(str("/tmp/", "a.dxf"), height = 3);'],
    ["a string from a list", 'files = ["/tmp/a.dxf"];\nlinear_extrude(files[0], height = 3);'],
    ["a string from a function", 'function p() = "/tmp/a.dxf";\nrotate_extrude(p());'],
    ["a string through a module parameter", 'module m(f) { linear_extrude(f, height = 3); }\nm("/tmp/a.dxf");'],
    ["a string as a later unnamed argument", 'linear_extrude(height = 3, "/tmp/a.dxf");'],
    // OpenSCAD names may start with a digit (review of 7d0d963: real OpenSCAD read the DXF).
    ["a variable named 2f", '2f="/tmp/a.dxf"; linear_extrude(2f, height=3);'],
    ["a variable named 9p in rotate_extrude", '9p="/tmp/a.dxf"; rotate_extrude(9p);'],
    // The lexer reads 1.5 as a number, then `include<`.
    ["include right after a number", "x = 1.5include</tmp/x.scad>;"],
    ["use right after a number", "x = 2.0use</tmp/x.scad>;"],
    // A string literal naming a path or a file OpenSCAD reads, anywhere as an
    // argument: here through a module parameter, the route that parametric
    // modules (allowed again) would otherwise open.
    ...[
      "/tmp/a",
      "C:\\Users\\someone\\a",
      "C:secret",
      "a.dxf",
      "a.svg",
      "a.stl",
      "a.off",
      "a.amf",
      "a.3mf",
      "a.csv",
      "a.png",
      "a.dat",
      "a.scad",
      "A.DXF",
    ].map((name): [string, string] => [
      `the string ${JSON.stringify(name)} through a module parameter`,
      `module m(f) { linear_extrude(f, height = 3); }\nm(${JSON.stringify(name)});`,
    ]),
    ["a slash written as \\x2f", 'module m(f) { linear_extrude(f, height = 3); }\nm("\\x2ftmp\\x2fa");'],
    ["a slash written as \\u002f", 'module m(f) { linear_extrude(f, height = 3); }\nm("\\u002ftmp\\u002fa");'],
    ["a path in echo()", 'echo("/etc/passwd");\ncube(1);'],
    ["a name built with chr()", "module m(f) { linear_extrude(f, height = 3); }\nm(chr(47));"],
  ];
  for (const [name, source] of FILE_READS) {
    it(`cad:export-stl does not run renderer-chosen source with ${name}`, async () => {
      setScad(source);
      const result = await call("cad:export-stl", { projectId, jobId });
      expect(result.stlPath).toBeTruthy();
      const runs = openscadRuns();
      // OpenSCAD still runs, on the app's own fallback shape instead.
      expect(runs.length).toBe(1);
      expect(runs[0].scad).not.toMatch(/\b(import\w*|surface|dxf_\w+)\b|\b(include|use)[\s>]*<|\bfile\s*=/);
      expect(runs[0].scad).toMatch(/^(cube|cylinder|sphere)\(/);
    });
  }

  it("cad:generate-preview refuses the same source", async () => {
    setScad('import("/etc/passwd");');
    await call("cad:generate-preview", { projectId, jobId });
    const runs = openscadRuns();
    expect(runs.length).toBe(1);
    expect(runs[0].scad).not.toContain("import");
  });

  it("refuses source over the size limit, and source with a NUL byte", async () => {
    setScad(`cube(1);\n${"// padding\n".repeat(30_000)}`);
    await call("cad:export-stl", { projectId, jobId });
    setScad("cube(1);\u0000import(\"/etc/passwd\");");
    await call("cad:export-stl", { projectId, jobId });
    const runs = openscadRuns();
    expect(runs.length).toBe(2);
    for (const run of runs) expect(run.scad.length).toBeLessThan(200);
  });

  const EXTRUDES_THAT_STAY: Array<[string, string]> = [
    ["linear_extrude(1)", "linear_extrude(1) square(10);"],
    ["linear_extrude(height=5)", "linear_extrude(height=5) square(10);"],
    ["rotate_extrude with named arguments", "rotate_extrude(angle = 270, convexity = 4, $fn = 48) translate([10, 0]) circle(r = 2);"],
    ["rotate_extrude with no arguments", "rotate_extrude() translate([10, 0]) square(2);"],
    ["text(\"Hello\")", 'linear_extrude(2) text("Hello", size = 10);'],
    ["a text label built with str()", 'w = 40;\nlinear_extrude(1) text(str("W = ", w, " mm"), size = 4);'],
    ["a number in exponent form", "linear_extrude(1e+1) square(5);"],
  ];
  for (const [name, source] of EXTRUDES_THAT_STAY) {
    it(`still runs extrusion source with ${name} unchanged`, async () => {
      setScad(source);
      await call("cad:export-stl", { projectId, jobId });
      const runs = openscadRuns();
      expect(runs.length).toBe(1);
      expect(runs[0].scad).toBe(source);
    });
  }

  // SR-10 allowlist: the unnamed arguments of linear_extrude/rotate_extrude
  // may only be number literals and arithmetic on them. A name, a call or a
  // string there could be the `file` parameter. These five ran unchanged under
  // the earlier name-tracking rule; with the allowlist they are refused and fall
  // back to the built-in shape. Their named forms keep running (below).
  const POSITIONAL_NAMES_NOW_FALL_BACK: Array<[string, string]> = [
    ["a numeric variable", "h = 5;\nlinear_extrude(h) square(10);"],
    ["a numeric expression with names", "w = 40; h = 10;\nlinear_extrude(h * 2 + 1, center = true) square([w, 20]);"],
    ["a math function", "linear_extrude(max(2, sqrt(16)), twist = 90, slices = 20) circle(r = 5);"],
    ["a parametric module", "module boss(h=5) { linear_extrude(h) circle(r = 3); }\nboss();"],
    ["a parametric module called with a value", "module plate(t=3, w=40) { linear_extrude(t) square([w, 20]); }\nplate(t = 4);\nplate(6, 30);"],
  ];
  for (const [name, source] of POSITIONAL_NAMES_NOW_FALL_BACK) {
    it(`falls back to the built-in shape for an unnamed extrusion argument with ${name}`, async () => {
      setScad(source);
      await call("cad:export-stl", { projectId, jobId });
      const runs = openscadRuns();
      expect(runs.length).toBe(1);
      expect(runs[0].scad).toMatch(/^(cube|cylinder|sphere)\(/);
    });
  }

  it("runs OpenSCAD in an empty temporary folder, removed afterwards (defence in depth)", async () => {
    setScad("cube([40, 20, 10]);");
    await call("cad:export-stl", { projectId, jobId });
    await call("cad:generate-preview", { projectId, jobId });
    const lines = fs.readFileSync(openscadCwdLog, "utf8").trim().split("\n");
    expect(lines).toHaveLength(2);
    const appCwd = fs.realpathSync(process.cwd());
    const tmpRoot = fs.realpathSync(os.tmpdir());
    for (const line of lines) {
      const [dir, entries] = line.split(" ");
      expect(dir).not.toBe(appCwd);
      expect(dir.startsWith(tmpRoot + path.sep)).toBe(true);
      expect(Number(entries)).toBe(0);
      expect(fs.existsSync(dir)).toBe(false);
    }
    expect(new Set(lines.map((line) => line.split(" ")[0])).size).toBe(2);
  });

  it("still runs ordinary generated source unchanged, including comments that mention import", async () => {
    const ordinary = [
      "// Bracket. We import nothing and use only built-in shapes.",
      "width = 40; depth = 20; height = 10;",
      "difference() {",
      "  cube([width, depth, height]);",
      "  translate([5, 5, -1]) cylinder(h = height + 2, r = 3, $fn = 32);",
      '  translate([0, 0, height - 1]) linear_extrude(1) text("use < 5 kg", size = 3);',
      "  profile = 2; // a name that ends in \"file\", and a comment: file = x.dxf, include> <",
      "  rotate_extrude(angle = 90, $fn = 24) translate([profile, 0]) square(1);",
      "}",
    ].join("\n");
    setScad(ordinary);
    await call("cad:export-stl", { projectId, jobId });
    const runs = openscadRuns();
    expect(runs.length).toBe(1);
    expect(runs[0].scad).toBe(ordinary);
  });

  it("passes OpenSCAD only absolute app paths besides its fixed flags", async () => {
    setScad("cube([40, 20, 10]);");
    await call("cad:export-stl", { projectId, jobId });
    await call("cad:generate-preview", { projectId, jobId });
    const flags = new Set(["-o", "--imgsize", "900,700", "--viewall"]);
    for (const run of openscadRuns()) {
      for (const arg of run.args.split(" ")) {
        if (!flags.has(arg)) expect(path.isAbsolute(arg)).toBe(true);
      }
    }
  });

  it("runOpenScad stops a render that never ends", () => {
    const scad = path.join(tmp, "forever.scad");
    fs.writeFileSync(scad, "// SLEEP_FOREVER\ncube(1);\n");
    const started = Date.now();
    const result = guards().runOpenScad(["-o", path.join(tmp, "forever.stl"), scad], { timeoutMs: 500 });
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(result.ok).toBe(false);
    expect(result.timedOut).toBe(true);
  });

  it("every openscad launch in ipc.ts goes through runOpenScad (no direct spawnSync)", () => {
    const source = fs.readFileSync(path.join(__dirname, "..", "ipc.ts"), "utf8");
    expect(source).not.toMatch(/spawnSync\(\s*["']openscad["']/);
    expect((source.match(/runOpenScad\(/g) ?? []).length).toBeGreaterThanOrEqual(3);
  });
});

describe("linear_extrude and rotate_extrude take only literal numbers as unnamed arguments (SR-10 allowlist)", () => {
  // Payloads with no path in any string literal and no "/" or extension in a
  // string, so only the extrusion rule can refuse them. The review of 4a51a94
  // ran the noext/a_mod and str(function) forms on the real OpenSCAD 2021.01:
  // each read the file, whatever its name or extension.
  const EXTRUSION_ONLY: Array<[string, string]> = [
    ["a module parameter default after another parameter", 'module m(a=1, p="noext") linear_extrude(p, height=3) square(1);\nm();'],
    ["a let() binding after another binding", 'p=1; let(a=1, p="noext") linear_extrude(p, height=3) square(1);'],
    ["a for() binding after another binding", 'p=1; for (a=[1], p=["noext"]) linear_extrude(p, height=3) square(1);'],
    [
      "a path built from str(function(x) x/2)",
      'f = function(x) x/2;\nmodule m(a=1, p=str(str(f)[15], "tmp", str(f)[15], "a.dx", "f")) linear_extrude(p, height=3) square(1);\nm();',
    ],
    ["a name built with chr()", "module m(a=1, p=chr([110, 111, 101, 120, 116])) linear_extrude(p, height=3) square(1);\nm();"],
    ["a path built with chr(47)", 'p = str(chr(47), "tmp", chr(47), "a.dx", "f");\nlinear_extrude(p, height=3) square(1);'],
    ["a file named noext", 'linear_extrude("noext", height=3) square(1);'],
    ["a file named a_mod in rotate_extrude", 'rotate_extrude("a_mod");'],
    ["a file named a_mod through a module parameter", 'module m(a=1, p="a_mod") rotate_extrude(p);\nm();'],
    ["parent_module() as the name", "module noext() { n = parent_module(0); linear_extrude(n, height=3) square(1); }\nnoext();"],
    ["a function call", 'function name() = "noext";\nlinear_extrude(name(), height=3) square(1);'],
    ["a later unnamed argument", 'linear_extrude(3, "noext") square(1);'],
    ["a file= named argument", 'linear_extrude(height=3, file="noext") square(1);'],
  ];
  const CANNOT_PARSE: Array<[string, string]> = [
    ["an unterminated call", "linear_extrude(1 square(1);"],
    ["mismatched brackets", "linear_extrude((1], height=3) square(1);"],
    ["the name without a call", "linear_extrude square(1);"],
    ["an empty argument", "linear_extrude(1, , height=3) square(1);"],
    ["a number glued to a name", "linear_extrude(2f, height=3) square(1);"],
  ];

  for (const [name, source] of [...EXTRUSION_ONLY, ...CANNOT_PARSE]) {
    it(`checkExtrudeArguments refuses ${name}`, () => {
      const { checkExtrudeArguments } = guards();
      expect(() => checkExtrudeArguments(source)).toThrow(/linear_extrude|rotate_extrude/);
    });
    it(`cad:export-stl falls back to the built-in shape for ${name}`, async () => {
      setScad(source);
      await call("cad:export-stl", { projectId, jobId });
      const runs = openscadRuns();
      expect(runs.length).toBe(1);
      expect(runs[0].scad).toMatch(/^(cube|cylinder|sphere)\(/);
    });
  }

  const STILL_RUNS: Array<[string, string]> = [
    ["linear_extrude(1)", "linear_extrude(1) square(10);"],
    ["linear_extrude(height=5)", "linear_extrude(height=5) square(10);"],
    ["text(\"Hello\")", 'linear_extrude(height = 2) text("Hello", size = 10);'],
    ["arithmetic on number literals", "linear_extrude(2 * (3 + 1.5e1) / 4 - .5) square(5);"],
    ["a negative literal", "linear_extrude(-3, center = true) square(5);"],
    ["a parametric module with named height", "module boss(h=5, r=3) { linear_extrude(height = h) circle(r); }\nboss();\nboss(h = 8, r = 4);"],
    [
      "named height, twist and scale from variables",
      "w = 40; h = 10; t = 30;\nlinear_extrude(height = h * 2 + 1, twist = t, scale = 0.5, center = true, slices = 20) square([w, 20]);",
    ],
    ["named arguments with math functions", "linear_extrude(height = max(2, sqrt(16)), $fn = 32) circle(r = 5);"],
    ["a parametric rotate_extrude", "module ring(a=270, n=48) { rotate_extrude(angle = a, $fn = n) translate([10, 0]) circle(r = 2); }\nring();"],
    ["a variable whose name contains the word", "linear_extrude_height = 3;\nlinear_extrude(height = linear_extrude_height) square(4);"],
  ];
  for (const [name, source] of STILL_RUNS) {
    it(`checkExtrudeArguments accepts ${name}`, () => {
      const { checkExtrudeArguments } = guards();
      expect(() => checkExtrudeArguments(source)).not.toThrow();
    });
    it(`cad:export-stl still runs ${name} unchanged`, async () => {
      setScad(source);
      await call("cad:export-stl", { projectId, jobId });
      const runs = openscadRuns();
      expect(runs.length).toBe(1);
      expect(runs[0].scad).toBe(source);
    });
  }
});

describe("nano-banana arguments (SR-09, SR-59, SR-50)", () => {
  const GEMINI_KEY = "gemini-key-NEVER-ON-THE-COMMAND-LINE";
  const useNano = (extra: Record<string, unknown> = {}) =>
    envModule.saveConfig({
      ...envModule.loadConfig(),
      useMockAgents: true,
      imageProvider: "nano-banana",
      nanoBananaBin: nanoStub,
      geminiApiKey: GEMINI_KEY,
      ...extra,
    });
  afterEach(() => envModule.saveConfig({ useMockAgents: true, imageProvider: "openai" }));

  it("the Gemini key goes to the program in its environment, not on its command line", async () => {
    useNano();
    await call("media:generate-image", { projectId, jobId, prompt: "a bracket" });
    const [run] = nanoRuns();
    expect(run).toBeTruthy();
    expect(run.args.join(" ")).not.toContain(GEMINI_KEY);
    expect(run.args).not.toContain("--api-key");
    expect(run.env).toBe(GEMINI_KEY);
  });

  for (const model of ["--api-key=stolen", "-o/etc/cron.d/x", "-", "flash\nsecond-line", "x".repeat(5_000)]) {
    it(`a model setting of ${JSON.stringify(model.slice(0, 30))} is not passed where an option is read`, async () => {
      useNano({ nanoBananaModel: model });
      await call("media:generate-image", { projectId, jobId, prompt: "a bracket" });
      const [run] = nanoRuns();
      const value = run.args[run.args.indexOf("-m") + 1];
      expect(value).toBe("flash");
    });
  }

  it("keeps an ordinary model name", async () => {
    useNano({ nanoBananaModel: "gemini-2.5-flash-image" });
    await call("media:generate-image", { projectId, jobId, prompt: "a bracket" });
    const [run] = nanoRuns();
    expect(run.args[run.args.indexOf("-m") + 1]).toBe("gemini-2.5-flash-image");
  });

  it("shell metacharacters in the prompt reach the program as one plain argument and run nothing", async () => {
    useNano();
    const prompt = `bracket $(touch ${shellMarker}); \`touch ${shellMarker}\` | touch ${shellMarker} && echo pwned > ${shellMarker}`;
    await call("media:generate-image", { projectId, jobId, prompt });
    const [run] = nanoRuns();
    expect(run.args[0]).toBe(prompt);
    expect(fs.existsSync(shellMarker)).toBe(false);
  });

  it("a prompt starting with '-' stays a plain argument", async () => {
    useNano();
    await call("media:generate-image", { projectId, jobId, prompt: "--api-key=attacker" });
    const [run] = nanoRuns();
    expect(run.args[0].startsWith("-")).toBe(false);
  });

  it("a prompt with a NUL byte is refused before launch, and the handler falls back", async () => {
    useNano();
    const media = await call("media:generate-image", { projectId, jobId, prompt: "a\u0000b" });
    expect(media).toBeTruthy();
    expect(nanoRuns()).toEqual([]);
  });
});

describe("PowerShell Expand-Archive quoting (SR-29)", () => {
  it("doubles single quotes so a path cannot end the quoted string", () => {
    const { powershellExpandArchiveArgs } = guards();
    const archive = "C:\\Users\\O'Brien\\AppData\\Roaming\\Forge\\uv.zip";
    const dest = "C:\\x'; Remove-Item -Recurse -Force $HOME; '";
    const args: string[] = powershellExpandArchiveArgs(archive, dest);
    expect(args.slice(0, 2)).toEqual(["-NoProfile", "-Command"]);
    expect(args[2]).toBe(
      "Expand-Archive -LiteralPath 'C:\\Users\\O''Brien\\AppData\\Roaming\\Forge\\uv.zip' " +
        "-DestinationPath 'C:\\x''; Remove-Item -Recurse -Force $HOME; ''' -Force"
    );
    // Every single quote inside a path is doubled, so the quoted strings are exactly two.
    const quotedStrings = args[2].replace(/''/g, "").match(/'[^']*'/g) ?? [];
    expect(quotedStrings).toHaveLength(2);
  });

  // PowerShell also ends a single-quoted string at U+2018, U+2019, U+201A and U+201B.
  for (const quote of ["\u2018", "\u2019", "\u201A", "\u201B"]) {
    it(`doubles the curly single quote U+${quote.charCodeAt(0).toString(16).toUpperCase()} too`, () => {
      const { powershellExpandArchiveArgs } = guards();
      const archive = `C:\\Users\\O${quote}Brien\\uv.zip`;
      const dest = `C:\\x${quote}; Remove-Item -Recurse -Force $HOME; ${quote}`;
      const command: string = powershellExpandArchiveArgs(archive, dest)[2];
      expect(command).toBe(
        `Expand-Archive -LiteralPath 'C:\\Users\\O${quote}${quote}Brien\\uv.zip' ` +
          `-DestinationPath 'C:\\x${quote}${quote}; Remove-Item -Recurse -Force $HOME; ${quote}${quote}' -Force`
      );
      // Read as PowerShell does: any of the five quote characters opens or closes
      // a string, and two in a row inside one are a literal quote.
      const SQ = /['\u2018-\u201B]/;
      const strings: string[] = [];
      let i = 0;
      while (i < command.length) {
        if (!SQ.test(command[i])) { i += 1; continue; }
        let text = "";
        i += 1;
        while (i < command.length) {
          if (SQ.test(command[i]) && SQ.test(command[i + 1] ?? "")) { text += command[i]; i += 2; }
          else if (SQ.test(command[i])) { i += 1; break; }
          else { text += command[i]; i += 1; }
        }
        strings.push(text);
      }
      expect(strings).toEqual([archive, dest]);
    });
  }

  it("gpu-runtime.ts builds its PowerShell command with that helper", () => {
    const source = fs.readFileSync(path.join(__dirname, "..", "labs", "gpu-runtime.ts"), "utf8");
    expect(source).toContain("powershellExpandArchiveArgs(");
    expect(source).not.toMatch(/-LiteralPath '\$\{/);
  });
});

describe("NODE_OPTIONS does not grow with every settings read (SR-61)", () => {
  it("adds --dns-result-order=ipv4first once, however often settings are read or saved", async () => {
    process.env.NODE_OPTIONS = "--max-old-space-size=4096";
    await call("config:save", { ...(await call("config:get")), forceIpv4: true });
    for (let i = 0; i < 50; i += 1) await call("config:get");
    await call("config:save", { ...(await call("config:get")), forceIpv4: true });
    const options = process.env.NODE_OPTIONS ?? "";
    expect(options.match(/--dns-result-order=ipv4first/g)).toHaveLength(1);
    expect(options).toContain("--max-old-space-size=4096");
    await call("config:save", { ...(await call("config:get")), forceIpv4: false });
  });

  it("keeps the original NODE_OPTIONS text exactly and only appends the flag", async () => {
    const original = '--require "/opt/my  dir/hook.js"   --max-old-space-size=4096';
    process.env.NODE_OPTIONS = original;
    await call("config:save", { ...(await call("config:get")), forceIpv4: true });
    await call("config:get");
    expect(process.env.NODE_OPTIONS).toBe(`${original} --dns-result-order=ipv4first`);
    await call("config:save", { ...(await call("config:get")), forceIpv4: false });
  });

  it("withNodeOption leaves the text unchanged when the flag is there, and sets it when empty", () => {
    const { withNodeOption } = guards();
    const flag = "--dns-result-order=ipv4first";
    const already = `--require "/opt/my  dir/hook.js"  ${flag}`;
    expect(withNodeOption(already, flag)).toBe(already);
    expect(withNodeOption(undefined, flag)).toBe(flag);
    expect(withNodeOption("", flag)).toBe(flag);
    // A longer flag that only starts with the same text is not the flag.
    expect(withNodeOption("--dns-result-order=ipv4firstx", flag)).toBe(`--dns-result-order=ipv4firstx ${flag}`);
  });
});

describe("openExternal opens only http(s) (SR-64, positive control)", () => {
  const REFUSED = [
    "file:///etc/passwd",
    "file://C:/Windows/System32/calc.exe",
    "javascript:alert(1)",
    "smb://attacker.example/share/payload.exe",
    "\\\\attacker.example\\share\\payload.exe",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox(1)",
    "ms-msdt:/id PCWDiagnostic",
    "search-ms:query=x&crumb=location:\\\\attacker.example",
    "ftp://attacker.example/x",
    "",
    "not a url",
    "x".repeat(100_000),
  ];
  it("externalHttpUrl refuses every other scheme", () => {
    const { externalHttpUrl } = guards();
    for (const target of REFUSED) expect({ target: target.slice(0, 40), url: externalHttpUrl(target) }).toEqual({ target: target.slice(0, 40), url: null });
  });

  it("externalHttpUrl keeps ordinary web links", () => {
    const { externalHttpUrl } = guards();
    expect(externalHttpUrl("https://example.com/a?b=c#d")).toBe("https://example.com/a?b=c#d");
    expect(externalHttpUrl("http://example.com")).toBe("http://example.com/");
  });

  it("main.ts opens external links only through externalHttpUrl", () => {
    const source = fs.readFileSync(path.join(__dirname, "..", "main.ts"), "utf8");
    const opens = source.match(/shell\.openExternal\(([^)]*)\)/g) ?? [];
    expect(opens.length).toBeGreaterThan(0);
    expect(source).toContain("externalHttpUrl(");
  });

  it("the codex sign-in link must be https on an OpenAI host", async () => {
    const { validateAuthUrl } = await import("../integrations/codex.js");
    for (const target of [
      "file:///etc/passwd",
      "javascript:alert(1)",
      "smb://chatgpt.com/x",
      "http://chatgpt.com/auth",
      "https://chatgpt.com.attacker.example/auth",
      "https://attacker.example/?next=https://chatgpt.com",
      "https://chatgpt.com@attacker.example/",
    ]) {
      expect(() => validateAuthUrl(target)).toThrow();
    }
    expect(validateAuthUrl("https://auth.openai.com/authorize?x=1")).toContain("https://auth.openai.com/");
  });
});
