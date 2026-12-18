/**
 * Checks for the places the main process starts a program or opens a link.
 *
 * Each helper either refuses input that would change what runs, or builds the
 * arguments so that input cannot be read as something else (an option, a
 * second quoted string, another scheme). The command-execution section of
 * SECURITY_REVIEW.md lists every launch site and which of these it uses.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** Raised for program input that is refused. `expected` keeps it out of crash reports. */
export class ExecInputError extends Error {
  readonly expected = true;
  constructor(message: string) {
    super(message);
    this.name = "ExecInputError";
  }
}

// ---------------------------------------------------------------------------
// OpenSCAD

/** Longest OpenSCAD source the app will run. Generated models are a few KB. */
export const MAX_SCAD_SOURCE = 100_000;
/** How long one OpenSCAD run may take before it is stopped. */
export const OPENSCAD_TIMEOUT_MS = 120_000;
export const OPENSCAD_VERSION_TIMEOUT_MS = 10_000;

/**
 * The source with comments and string literals blanked out, so a word inside
 * them (a comment saying "import", a label text("use < 5 kg")) is not mistaken
 * for a statement, and a statement cannot hide inside what looks like one.
 */
const scadCode = (source: string) => {
  let out = "";
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === "/" && next === "/") {
      while (i < source.length && source[i] !== "\n") i += 1;
      out += " ";
    } else if (ch === "/" && next === "*") {
      const end = source.indexOf("*/", i + 2);
      i = end === -1 ? source.length : end + 2;
      out += " ";
    } else if (ch === '"') {
      i += 1;
      while (i < source.length && source[i] !== '"') i += source[i] === "\\" ? 2 : 1;
      i += 1;
      out += '""';
    } else {
      out += ch;
      i += 1;
    }
  }
  return out;
};

/**
 * Ways OpenSCAD source makes OpenSCAD read another file (SR-10):
 * - `include <…>` and `use <…>`. The lexer accepts any whitespace or `>`
 *   between the keyword and `<` (`include></etc/passwd>`).
 * - `import()` and every `import_…()` variant (`import_stl`, `import_off`,
 *   `import_dxf`) load geometry.
 * - `surface()` loads a height map from a text file of numbers or a PNG.
 * - `dxf_dim()`, `dxf_cross()` and any other `dxf_…` read DXF files.
 * - A `file =` argument, as in `linear_extrude(file = …)` and
 *   `rotate_extrude(file = …)`, reads a DXF file.
 * The app's own models never need any of them. In source chosen by a
 * compromised renderer (through the parsed idea or its own LLM address) they
 * read local files into an STL the renderer can then load. This is a deny-list
 * of OpenSCAD's file-reading forms; a new OpenSCAD release that adds one needs
 * an entry here.
 */
const FILE_READING = /(?<![$A-Za-z_])(include|use)[\s>]*<|(?<![$A-Za-z_])import\w*|(?<![$A-Za-z_])surface(?!\w)|(?<![$A-Za-z_])dxf_\w+|(?<![$A-Za-z_])file\s*=|(?<![$A-Za-z_])chr\s*\(/;

/**
 * The text of every string literal in the source, with OpenSCAD's escapes
 * decoded (`\x2f` and `\u002f` are "/"), skipping comments the same way
 * `scadCode` does.
 */
const scadStrings = (source: string) => {
  const strings: string[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === "/" && next === "/") {
      while (i < source.length && source[i] !== "\n") i += 1;
    } else if (ch === "/" && next === "*") {
      const end = source.indexOf("*/", i + 2);
      i = end === -1 ? source.length : end + 2;
    } else if (ch === '"') {
      let text = "";
      i += 1;
      while (i < source.length && source[i] !== '"') {
        if (source[i] !== "\\") {
          text += source[i];
          i += 1;
          continue;
        }
        const kind = source[i + 1] ?? "";
        const hex = (len: number) => {
          const digits = source.slice(i + 2, i + 2 + len);
          return /^[0-9a-fA-F]+$/.test(digits) ? String.fromCodePoint(parseInt(digits, 16)) : null;
        };
        const decoded =
          kind === "x" ? hex(2) : kind === "u" ? hex(4) : kind === "U" ? hex(6) :
          kind === "n" ? "\n" : kind === "t" ? "\t" : kind === "r" ? "\r" : kind;
        if (decoded !== null && (kind === "x" || kind === "u" || kind === "U")) {
          text += decoded;
          i += 2 + (kind === "x" ? 2 : kind === "u" ? 4 : 6);
        } else {
          text += decoded ?? kind;
          i += 2;
        }
      }
      i += 1;
      strings.push(text);
    } else {
      i += 1;
    }
  }
  return strings;
};

/** Extensions of the files OpenSCAD 2021.01 reads (import, surface, include/use) and a few more. */
const SCAD_FILE_EXTENSION = /\.(dxf|svg|stl|off|amf|3mf|csv|png|dat|scad|obj)$/i;

/**
 * A string literal that names a path or a file OpenSCAD reads: it contains "/"
 * or "\", starts with a Windows drive ("C:name" is relative to that drive's
 * current folder), or ends in a readable extension. This is an extra layer
 * only, not a backstop: OpenSCAD can build a path without any such literal
 * (`str()` of a function literal contains "/"), so the extrusion allowlist
 * and the known-forms check do not rely on it (see SR-10).
 */
const pathLikeString = (source: string) =>
  scadStrings(source).find((text) => /[\\/]/.test(text) || /^[A-Za-z]:/.test(text) || SCAD_FILE_EXTENSION.test(text.trim()));

// ---------------------------------------------------------------------------
// The extrusion allowlist (SR-10)

/**
 * True when `arg` is a number literal or arithmetic on number literals only:
 * numbers (`3`, `1.5`, `.5`, `1e+3`), `+ - * / % ^`, unary signs and
 * parentheses. A name, a call, a string, a vector or anything else is false.
 * Parsed by a small recursive-descent parser that must consume every token.
 */
const isLiteralArithmetic = (arg: string): boolean => {
  const tokens: string[] = [];
  const TOKEN = /\s*(?:((?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)(?![\w.$])|([-+*/%^()]))/y;
  let at = 0;
  const text = arg.trim();
  while (at < text.length) {
    TOKEN.lastIndex = at;
    const m = TOKEN.exec(text);
    if (!m) return false;
    tokens.push(m[1] ?? m[2]);
    at = TOKEN.lastIndex;
    while (at < text.length && /\s/.test(text[at])) at += 1;
  }
  let i = 0;
  const isNumber = (t: string | undefined) => t !== undefined && /^(\d|\.\d)/.test(t);
  const primary = (): boolean => {
    while (tokens[i] === "+" || tokens[i] === "-") i += 1;
    if (isNumber(tokens[i])) {
      i += 1;
      return true;
    }
    if (tokens[i] !== "(") return false;
    i += 1;
    if (!expression() || tokens[i] !== ")") return false;
    i += 1;
    return true;
  };
  const expression = (): boolean => {
    if (!primary()) return false;
    while (i < tokens.length && /^[-+*/%^]$/.test(tokens[i])) {
      i += 1;
      if (!primary()) return false;
    }
    return true;
  };
  return tokens.length > 0 && expression() && i === tokens.length;
};

/**
 * The top-level arguments of the call whose "(" is at `open`, or null when the
 * call cannot be read with certainty: unterminated, or with brackets that do
 * not match.
 */
const strictCallArguments = (code: string, open: number): string[] | null => {
  const closer: Record<string, string> = { "(": ")", "[": "]", "{": "}" };
  const stack: string[] = [];
  const args: string[] = [];
  let current = "";
  for (let i = open + 1; i < code.length; i += 1) {
    const ch = code[i];
    if (ch in closer) stack.push(closer[ch]);
    else if (ch === ")" || ch === "]" || ch === "}") {
      if (stack.length === 0) {
        if (ch !== ")") return null;
        args.push(current);
        // `f()` has no arguments; `f(1, )` or `f(, 1)` has an empty one.
        if (args.length === 1 && !args[0].trim()) return [];
        return args.map((arg) => arg.trim());
      }
      if (stack.pop() !== ch) return null;
    }
    if (ch === "," && stack.length === 0) {
      args.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  return null;
};

const NAMED_ARGUMENT = /^(\$?\w+)\s*=(?!=)/;

/**
 * Every problem with the `linear_extrude` and `rotate_extrude` calls in `code`
 * (the source with comments and strings blanked). The first unnamed parameter
 * of both is `file`, and OpenSCAD 2021.01 reads any file named there as DXF,
 * whatever its extension. Trying to work out which names can hold a string
 * was bypassed four times, so this is an allowlist instead: every unnamed
 * argument must be a number literal or arithmetic on number literals
 * (`isLiteralArithmetic`), and the named argument `file` is refused. Named
 * arguments such as `height = h`, `twist = t` or `$fn = n` are allowed with any
 * value: none of them reads a file. A call that cannot be read with certainty
 * (unterminated, mismatched brackets, an empty argument, the name with no "(")
 * is refused. `linear_extrude(h)` with a variable is refused too; it is
 * written `linear_extrude(height = h)`.
 */
const extrusionProblems = (code: string): string[] => {
  const problems: string[] = [];
  for (const m of code.matchAll(/(?<![$A-Za-z_])(linear_extrude|rotate_extrude)(?!\w)/g)) {
    const name = m[1];
    let open = (m.index ?? 0) + name.length;
    while (open < code.length && /\s/.test(code[open])) open += 1;
    if (code[open] !== "(") {
      problems.push(`${name} without a call`);
      continue;
    }
    const args = strictCallArguments(code, open);
    if (args === null) {
      problems.push(`${name}(…) that cannot be read with certainty`);
      continue;
    }
    for (const arg of args) {
      if (!arg) {
        problems.push(`${name}(…) with an empty argument`);
        continue;
      }
      const named = NAMED_ARGUMENT.exec(arg);
      if (named) {
        if (named[1] === "file") problems.push(`${name}(file = …)`);
        continue;
      }
      if (!isLiteralArithmetic(arg)) problems.push(`${name}(${arg.slice(0, 40)}…), whose unnamed argument is not a literal number`);
    }
  }
  return problems;
};

/**
 * The extrusion allowlist on its own: throws ExecInputError when a
 * `linear_extrude`/`rotate_extrude` call has an unnamed argument that is not
 * literal arithmetic, a `file =` argument, or cannot be read with certainty.
 */
export const checkExtrudeArguments = (source: string) => {
  const problems = extrusionProblems(scadCode(source));
  if (problems.length) throw new ExecInputError(`OpenSCAD source refused: ${problems[0]} (SR-10).`);
  return source;
};

/** Returns `source` if OpenSCAD may run it; throws ExecInputError otherwise. */
export const checkScadSource = (source: string) => {
  if (typeof source !== "string" || !source.trim()) throw new ExecInputError("OpenSCAD source is empty.");
  if (source.length > MAX_SCAD_SOURCE) {
    throw new ExecInputError(`OpenSCAD source is too long (over ${MAX_SCAD_SOURCE} characters).`);
  }
  if (source.includes("\0")) throw new ExecInputError("OpenSCAD source contains a NUL byte.");
  const code = scadCode(source);
  const match = FILE_READING.exec(code);
  if (match) throw new ExecInputError(`OpenSCAD source refused: it reads another file (${match[0].trim()}).`);
  const pathLike = pathLikeString(source);
  if (pathLike !== undefined) {
    throw new ExecInputError(`OpenSCAD source refused: a string names a path or a file OpenSCAD reads (${JSON.stringify(pathLike.slice(0, 80))}).`);
  }
  checkExtrudeArguments(source);
  return source;
};

export type OpenScadRun = {
  ok: boolean;
  status: number | null;
  timedOut: boolean;
  stdout: string;
  stderr: string;
  error?: Error;
};

/**
 * Runs OpenSCAD with a time limit. It is synchronous, so a model that never
 * finishes rendering used to freeze the whole main process (SR-58); now it is
 * killed after `timeoutMs`. No shell is used, and the program is looked up on
 * the PATH of this process's environment. As defence in depth it runs in a new,
 * empty temporary folder, removed afterwards, so nothing OpenSCAD resolves
 * against its working folder finds the app's files. (A relative path inside
 * SCAD source resolves against the .scad file's own folder, which is why
 * checkScadSource is the real control.)
 */
export const runOpenScad = (args: string[], options: { timeoutMs?: number } = {}): OpenScadRun => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "forge-openscad-"));
  try {
    return runOpenScadIn(cwd, args, options.timeoutMs ?? OPENSCAD_TIMEOUT_MS);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
};

const runOpenScadIn = (cwd: string, args: string[], timeoutMs: number): OpenScadRun => {
  const result = spawnSync("openscad", args, {
    cwd,
    encoding: "utf8",
    env: process.env,
    timeout: timeoutMs,
    killSignal: "SIGKILL",
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
  });
  const timedOut = (result.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT";
  return {
    ok: result.status === 0 && !result.error,
    status: result.status,
    timedOut,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    error: result.error,
  };
};

// ---------------------------------------------------------------------------
// Command-line arguments

/**
 * A free-text value passed as a program's positional argument. One that starts
 * with "-" would be read as an option, so it gets a leading space, which keeps
 * the text the same for a model (SR-50).
 */
export const cliPositional = (value: string) => (value.startsWith("-") ? ` ${value}` : value);

/** Option values the app passes for settings such as a model name. */
const CLI_OPTION_VALUE = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,199}$/;

/**
 * A setting passed as the value of an option (`-m <model>`). Anything that is
 * not a plain name (starts with "-", has spaces or control characters, or is
 * over 200 characters) is replaced by `fallback`, so a renderer-set value
 * cannot become an option of its own (SR-59).
 */
export const cliOptionValue = (value: unknown, fallback: string) =>
  typeof value === "string" && CLI_OPTION_VALUE.test(value) ? value : fallback;

/**
 * A PowerShell single-quoted string. PowerShell treats ' and the curly single
 * quotes U+2018, U+2019, U+201A and U+201B alike: any of them ends the string,
 * and two in a row inside it stand for one. So each is written twice (SR-29).
 */
export const powershellLiteral = (value: string) => `'${value.replace(/['\u2018-\u201B]/g, "$&$&")}'`;

/**
 * Arguments for `powershell` to unpack a zip. Paths are single-quoted literals
 * with their quotes doubled, so a path such as C:\Users\O'Brien\… neither
 * breaks the command nor ends the string early (SR-29).
 */
export const powershellExpandArchiveArgs = (archivePath: string, destinationPath: string) => [
  "-NoProfile",
  "-Command",
  `Expand-Archive -LiteralPath ${powershellLiteral(archivePath)} -DestinationPath ${powershellLiteral(destinationPath)} -Force`,
];

// ---------------------------------------------------------------------------
// Environment

/**
 * Adds `flag` to a NODE_OPTIONS value once (SR-61). The existing text is kept
 * exactly as it was, quoting and spacing included: when the flag is already one
 * of its words it is returned unchanged, otherwise the flag is appended.
 */
export const withNodeOption = (current: string | undefined, flag: string) => {
  const text = current ?? "";
  if (text.split(/\s+/).includes(flag)) return text;
  return text.trim() ? `${text} ${flag}` : flag;
};

// ---------------------------------------------------------------------------
// External links

/**
 * The link to hand to the operating system, or null. Only http(s) is opened:
 * file:, smb:, UNC paths, javascript:, data:, ms-msdt: and other handlers can
 * run programs or reach file shares (SR-64).
 */
export const externalHttpUrl = (target: unknown): string | null => {
  if (typeof target !== "string" || !target || target.length > 8_192) return null;
  try {
    const url = new URL(target);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
};
