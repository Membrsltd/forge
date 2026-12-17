/**
 * Checks for the places the main process starts a program or opens a link.
 *
 * Each helper either refuses input that would change what runs, or builds the
 * arguments so that input cannot be read as something else (an option, a
 * second quoted string, another scheme). The command-execution section of
 * SECURITY_REVIEW.md lists every launch site and which of these it uses.
 */
import { spawnSync } from "node:child_process";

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
const FILE_READING = /\b(include|use)[\s>]*<|\bimport\w*\b|\bsurface\b|\bdxf_\w+|\bfile\s*=/;

/** Returns `source` if OpenSCAD may run it; throws ExecInputError otherwise. */
export const checkScadSource = (source: string) => {
  if (typeof source !== "string" || !source.trim()) throw new ExecInputError("OpenSCAD source is empty.");
  if (source.length > MAX_SCAD_SOURCE) {
    throw new ExecInputError(`OpenSCAD source is too long (over ${MAX_SCAD_SOURCE} characters).`);
  }
  if (source.includes("\0")) throw new ExecInputError("OpenSCAD source contains a NUL byte.");
  const match = FILE_READING.exec(scadCode(source));
  if (match) throw new ExecInputError(`OpenSCAD source refused: it reads another file (${match[0].trim()}).`);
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
 * the PATH of this process's environment.
 */
export const runOpenScad = (args: string[], options: { timeoutMs?: number } = {}): OpenScadRun => {
  const result = spawnSync("openscad", args, {
    encoding: "utf8",
    env: process.env,
    timeout: options.timeoutMs ?? OPENSCAD_TIMEOUT_MS,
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
