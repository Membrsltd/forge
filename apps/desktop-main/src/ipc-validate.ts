/**
 * Input rules for every ipcMain channel in ipc.ts.
 *
 * Everything a channel receives comes from the renderer (or, on the web
 * adapter, from an HTTP body), so none of it is trusted: not its type, its
 * shape, its size or its keys. ipc.ts registers each handler through
 * `checkedHandler`, which looks the channel up in IPC_INPUT_RULES and runs its
 * rule on the arguments before the handler sees them. A channel with no rule
 * cannot be registered at all, so a new handler cannot skip this by accident.
 *
 * A rule only accepts or refuses. It never rewrites the arguments, so a payload
 * that passes reaches the handler exactly as the renderer sent it.
 */
import fs from "node:fs";
import path from "node:path";

/** Raised for a payload that breaks its channel's rule. `expected` keeps it out of crash reports. */
export class IpcInputError extends Error {
  readonly expected = true;
  constructor(message: string) {
    super(message);
    this.name = "IpcInputError";
  }
}

const fail = (message: string): never => {
  throw new IpcInputError(message);
};

/** Upper bounds, in characters unless named otherwise. */
export const IPC_LIMITS = {
  id: 128,
  name: 500,
  short: 2_000,
  url: 2_048,
  path: 4_096,
  secret: 4_096,
  // Image prompts are built from the AI-written report summary, which can run to
  // several thousand characters.
  prompt: 32_000,
  text: 50_000,
  longText: 200_000,
  listItems: 1_000,
  configKeys: 200,
  costEntries: 2_000,
} as const;

/**
 * Ids are UUIDs made by the database or by the renderer (`crypto.randomUUID`,
 * or `Date.now()` as a fallback). Letters, digits, `-` and `_` cover all of
 * them, and refuse anything that could mean a path (`/`, `\`, `.`) or SQL text.
 */
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/** Keys that change an object's prototype or constructor when copied with assignment. */
export const FORBIDDEN_KEYS = ["__proto__", "constructor", "prototype"] as const;

const describe = (value: unknown) =>
  value === null ? "null" : Array.isArray(value) ? "a list" : typeof value;

export const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

/** Refuses `__proto__`, `constructor` and `prototype` as own keys, at any depth. */
export const assertNoForbiddenKeys = (value: unknown, label: string, depth = 0): void => {
  if (depth > 8) fail(`${label} is nested too deeply.`);
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoForbiddenKeys(item, `${label}[${index}]`, depth + 1));
    return;
  }
  if (typeof value !== "object" || value === null || ArrayBuffer.isView(value) || value instanceof ArrayBuffer) {
    return;
  }
  for (const key of Object.getOwnPropertyNames(value)) {
    if ((FORBIDDEN_KEYS as readonly string[]).includes(key)) {
      fail(`${label} has a forbidden key "${key}".`);
    }
    assertNoForbiddenKeys((value as Record<string, unknown>)[key], `${label}.${key}`, depth + 1);
  }
};

// ---------------------------------------------------------------------------
// Field rules. Each takes (value, label) and throws IpcInputError on a refusal.

export type FieldRule = (value: unknown, label: string) => void;

export const id: FieldRule = (value, label) => {
  if (typeof value !== "string" || value.length === 0 || value.length > IPC_LIMITS.id || !ID_PATTERN.test(value)) {
    fail(`${label} is not a valid id.`);
  }
};

export const text =
  (max: number, options: { required?: boolean } = {}): FieldRule =>
  (value, label) => {
    if (typeof value !== "string") fail(`${label} must be text, not ${describe(value)}.`);
    const textValue = value as string;
    if (textValue.length > max) fail(`${label} is too long (over ${max} characters).`);
    if (options.required && !textValue.trim()) fail(`${label} is required.`);
  };

export const bool: FieldRule = (value, label) => {
  if (typeof value !== "boolean") fail(`${label} must be true or false, not ${describe(value)}.`);
};

export const finiteNumber: FieldRule = (value, label) => {
  if (typeof value !== "number" || !Number.isFinite(value)) fail(`${label} must be a number.`);
};

export const oneOf =
  (...allowed: string[]): FieldRule =>
  (value, label) => {
    if (typeof value !== "string" || !allowed.includes(value)) {
      fail(`${label} must be one of ${allowed.join(", ")}.`);
    }
  };

/** `undefined` passes; anything else must pass `rule`. `null` passes too when `allowNull` is set. */
export const optional =
  (rule: FieldRule, allowNull = false): FieldRule =>
  (value, label) => {
    if (value === undefined || (allowNull && value === null)) return;
    rule(value, label);
  };

export const listOf =
  (rule: FieldRule, max: number = IPC_LIMITS.listItems): FieldRule =>
  (value, label) => {
    if (!Array.isArray(value)) fail(`${label} must be a list, not ${describe(value)}.`);
    const list = value as unknown[];
    if (list.length > max) fail(`${label} has too many entries (over ${max}).`);
    list.forEach((item, index) => rule(item, `${label}[${index}]`));
  };

/**
 * A plain object with exactly the listed keys, each optional unless its rule
 * refuses `undefined`. An unknown key is refused: several handlers store the
 * whole object, so a key nobody checks would be kept.
 */
export const shape =
  (fields: Record<string, FieldRule>): FieldRule =>
  (value, label) => {
    if (!isPlainObject(value)) fail(`${label} must be an object, not ${describe(value)}.`);
    assertNoForbiddenKeys(value, label);
    const record = value as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (!Object.prototype.hasOwnProperty.call(fields, key)) fail(`${label} has an unexpected field "${key}".`);
    }
    for (const [key, rule] of Object.entries(fields)) {
      rule(record[key], `${label}.${key}`);
    }
  };

/** A plain object of `name -> value` whose names are not known in advance. */
export const recordOf =
  (valueRule: FieldRule, options: { maxEntries: number; maxKeyLength: number }): FieldRule =>
  (value, label) => {
    if (!isPlainObject(value)) fail(`${label} must be an object, not ${describe(value)}.`);
    assertNoForbiddenKeys(value, label);
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length > options.maxEntries) fail(`${label} has too many entries (over ${options.maxEntries}).`);
    for (const [key, item] of entries) {
      if (key.length > options.maxKeyLength) fail(`${label} has a name over ${options.maxKeyLength} characters.`);
      valueRule(item, `${label}["${key}"]`);
    }
  };

/** Raw bytes: an ArrayBuffer or a typed-array view of one. */
export const bytes: FieldRule = (value, label) => {
  /*
   * Base64 text counts as bytes: the renderer sends a recorded video either as
   * an ArrayBuffer or as base64 text, and readVideoBytes in ipc.ts reads both.
   * The text is only let past the shape check here -- that it decodes, is not
   * empty and is within the size limit is still readVideoBytes's answer.
   */
  const base64 = typeof value === "string" && value.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(value);
  if (!(value instanceof ArrayBuffer) && !ArrayBuffer.isView(value) && !base64) {
    fail(`${label} must be binary data or base64 text, not ${describe(value)}.`);
  }
};

/** One config value: settings are all scalars. */
const configValue: FieldRule = (value, label) => {
  if (value === undefined || value === null || typeof value === "boolean") return;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) fail(`${label} must be a finite number.`);
    return;
  }
  if (typeof value === "string") {
    if (value.length > IPC_LIMITS.secret) fail(`${label} is too long (over ${IPC_LIMITS.secret} characters).`);
    return;
  }
  fail(`${label} must be text, a number or true/false, not ${describe(value)}.`);
};

// ---------------------------------------------------------------------------
// Channel rules. A rule receives the arguments after the event.

export type ArgsRule = (args: unknown[]) => void;

const none: ArgsRule = (args) => {
  if (args.some((arg) => arg !== undefined)) fail("This request takes no arguments.");
};

/** Positional arguments; arguments past the listed ones must be absent. */
const positional =
  (...rules: Array<[string, FieldRule]>): ArgsRule =>
  (args) => {
    if (args.slice(rules.length).some((arg) => arg !== undefined)) fail("Too many arguments.");
    rules.forEach(([label, rule], index) => rule(args[index], label));
  };

/**
 * An optional argument the renderer may leave out. The web adapter carries
 * arguments as JSON, where a missing one (`undefined` in an args array)
 * arrives as `null`, so `null` means "left out" here too. Anything else must
 * still pass `rule`.
 */
const omittable = (rule: FieldRule): FieldRule => optional(rule, true);

const projectId: [string, FieldRule] = ["projectId", id];
const jobId: [string, FieldRule] = ["jobId", id];
const payload = (fields: Record<string, FieldRule>): ArgsRule => positional(["payload", shape(fields)]);
const projectJob = { projectId: id, jobId: id };
const label = optional(text(IPC_LIMITS.name));

const draftFields = {
  title: optional(text(IPC_LIMITS.name)),
  summary: optional(text(IPC_LIMITS.text)),
  description: optional(text(IPC_LIMITS.longText)),
  constraints: optional(text(IPC_LIMITS.text)),
  assumptions: optional(text(IPC_LIMITS.text)),
  targetUsers: optional(text(IPC_LIMITS.text)),
  environment: optional(text(IPC_LIMITS.text)),
  // A DraftRecord read back from draft:get and saved again carries these.
  id: optional(id),
  projectId: optional(id),
  updatedAt: optional(text(IPC_LIMITS.name)),
};

const listField = optional(listOf(text(IPC_LIMITS.text)));
const parsedFields = {
  title: optional(text(IPC_LIMITS.name)),
  summary: optional(text(IPC_LIMITS.text)),
  constraints: listField,
  assumptions: listField,
  targetUsers: listField,
  environment: listField,
  risks: listField,
  projectId: optional(id),
  updatedAt: optional(text(IPC_LIMITS.name)),
};

const longOptional = optional(text(IPC_LIMITS.text));

export const IPC_INPUT_RULES: Record<string, ArgsRule> = {
  "project:list": none,
  "project:create": positional(["name", optional(text(IPC_LIMITS.name))]),
  "project:delete": positional(projectId),
  "project:rename": positional(projectId, ["name", optional(text(IPC_LIMITS.name))]),
  "run:record": positional(projectId, ["status", text(64, { required: true })]),
  "draft:get": positional(projectId),
  "draft:save": positional(projectId, ["draft", shape(draftFields)]),
  "idea:parse-freetext": positional(["freetext", text(IPC_LIMITS.longText, { required: true })]),
  "parsed:get": positional(projectId),
  "parsed:save": positional(projectId, ["parsed", shape(parsedFields)]),
  "settings:get": positional(projectId),
  "settings:accept-disclaimer": positional(projectId),
  "research:test": positional(["query", text(IPC_LIMITS.short, { required: true })]),
  "research:open": none,
  "research:browser": none,
  "labs:probe": none,
  "gpu:detect": none,
  "gpu:install": positional([
    "options",
    omittable(shape({ packs: optional(listOf(oneOf("boltz2", "rfdiffusion"), 2)) })),
  ]),
  "gpu:cancel": none,
  "gpu:weights-status": none,
  "gpu:download-weights": none,
  "gpu:remove": none,
  "app:check-update": none,
  "config:get": none,
  "config:save": positional([
    "config",
    recordOf(configValue, { maxEntries: IPC_LIMITS.configKeys, maxKeyLength: 64 }),
  ]),
  "codex:status": none,
  "setup:detect": none,
  "claude:status": none,
  "setup:connect": payload({
    candidate: shape({
      kind: oneOf("codex", "claude-signin", "openai", "anthropic", "local"),
      apiKey: optional(text(IPC_LIMITS.secret)),
      useEnvKey: optional(bool),
      baseUrl: optional(text(IPC_LIMITS.url)),
      model: optional(text(IPC_LIMITS.name)),
    }),
    test: optional(bool),
    save: optional(bool),
  }),
  "codex:login": none,
  "codex:logout": none,
  "simulation-providers:list": none,
  "simulation-providers:save": payload({
    id: optional(id),
    name: text(IPC_LIMITS.name, { required: true }),
    baseUrl: text(IPC_LIMITS.url, { required: true }),
    apiKey: optional(text(IPC_LIMITS.secret)),
  }),
  "simulation-providers:delete": payload({ id }),
  "simulation:check-external": positional(["payload", omittable(shape({ providerId: optional(id) }))]),
  "dialog:pick-export-destination": positional([
    "payload",
    omittable(shape({ format: optional(oneOf("zip", "folder")) })),
  ]),
  "report:list-bundles": positional(projectId),
  "openai:list-models": none,
  "local:list-models": positional(["baseUrl", omittable(text(IPC_LIMITS.url))]),
  "system:get-openscad": none,
  "system:get-gpu-info": none,
  "analysis:latest": positional(projectId),
  "analysis:list": positional(projectId),
  "analysis:get": positional(jobId),
  "analysis:cancel": positional(jobId),
  "evidence:list": positional(projectId),
  "report:latest": positional(projectId),
  "report:by-job": positional(jobId),
  "media:list": positional(jobId),
  "media:list-by-project": positional(projectId),
  "media:load-model": payload({ filePath: text(IPC_LIMITS.path, { required: true }) }),
  "media:generate-image": payload({ ...projectJob, prompt: optional(text(IPC_LIMITS.prompt)), label }),
  // durationS is clamped to 2–15 s where it is used (grokImagine.ts).
  "media:generate-video": payload({
    ...projectJob,
    prompt: optional(text(IPC_LIMITS.prompt)),
    label,
    durationS: optional(finiteNumber),
  }),
  "grok:status": none,
  // Simulator Lab. start takes the result to work from; the rest take an id.
  "simlab:start": payload({ ...projectJob, preset: optional(oneOf("quick", "standard", "overnight")) }),
  "simlab:pause": positional(["Simulator Lab run id", id]),
  "simlab:resume": positional(["Simulator Lab run id", id]),
  "simlab:stop": positional(["Simulator Lab run id", id]),
  "simlab:get": positional(["Simulator Lab run id", id]),
  "simlab:list": positional(projectId),
  // No size cap on `data` yet: the largest real timelapse is a product decision (SR-28).
  "media:save-video": payload({ ...projectJob, label, mime: optional(text(100)), data: bytes }),
  "simulation:generate-infographic": payload({ ...projectJob, label }),
  "simulation:export-bom": payload({ ...projectJob, format: optional(oneOf("csv", "json")) }),
  "simulation:generate-build-plan": payload(projectJob),
  "cad:generate-blueprint": payload({ ...projectJob, label }),
  "cad:export-stl": payload({ ...projectJob, forceOpenScad: optional(bool) }),
  /*
   * The real-world CAD exports. Each takes the project and job it exports and
   * nothing else, so each is checked as strictly as the STL export beside it.
   */
  "cad:export-source": payload(projectJob),
  "cad:export-gltf": payload(projectJob),
  "cad:export-blueprint-svg": payload(projectJob),
  "cad:export-blueprint-pdf": payload(projectJob),
  "cad:export-animation": payload(projectJob),
  "cad:generate-preview": payload({ ...projectJob, label }),
  "cad:check-trellis": none,
  "cad:check-trellis-auth": none,
  "cad:generate-trellis": payload({ ...projectJob, mediaId: optional(id), label }),
  "analysis:export-pdf": positional(jobId),
  "shell:show-export": positional(["filePath", text(IPC_LIMITS.path, { required: true })]),
  "report:export-exec-pdf": positional(jobId),
  "report:export-exec-reel": positional(jobId),
  "roadmap:generate-sop": payload({
    ...projectJob,
    label: text(IPC_LIMITS.name, { required: true }),
    summary: longOptional,
    deliverable: longOptional,
  }),
  "report:generate-assumption-map": payload(projectJob),
  "experiments:list": payload({ projectId: id, jobId: optional(id) }),
  "experiments:save": payload({
    id,
    ...projectJob,
    title: text(IPC_LIMITS.name),
    status: oneOf("planned", "running", "passed", "failed"),
    hypothesis: longOptional,
    approach: longOptional,
    successCriteria: longOptional,
    costEstimate: optional(finiteNumber, true),
    outcome: longOptional,
    impact: longOptional,
    notes: longOptional,
    /*
     * An entry read back from experiments:list and saved again carries its own
     * timestamps, as a DraftRecord does. The database sets them either way
     * (saveExperiment takes the entry without them), so they are accepted and
     * ignored rather than refused, which would break editing an experiment.
     */
    createdAt: optional(text(IPC_LIMITS.name)),
    updatedAt: optional(text(IPC_LIMITS.name)),
  }),
  "decisions:list": payload({ projectId: id, jobId: optional(id) }),
  "decisions:add": payload({
    ...projectJob,
    decision: text(IPC_LIMITS.text, { required: true }),
    owner: optional(text(IPC_LIMITS.name)),
    status: optional(oneOf("approved", "hold", "rejected", "needs-review")),
    rationale: longOptional,
  }),
  "report:export-pitch-pack": positional(jobId),
  "report:export-compliance-pack": payload(projectJob),
  "report:export-rfq-pack": payload({
    ...projectJob,
    costOverrides: optional(
      recordOf(finiteNumber, { maxEntries: IPC_LIMITS.costEntries, maxKeyLength: IPC_LIMITS.name })
    ),
  }),
  "report:export-bundle": payload({
    ...projectJob,
    format: optional(oneOf("zip", "folder")),
    destination: optional(text(IPC_LIMITS.path)),
    includePdf: optional(bool),
  }),
  "analysis:start": (args) => {
    if (typeof args[0] === "string") return positional(projectId)(args);
    return payload({ projectId: id, forceReparse: optional(bool) })(args);
  },
  "simulation:run": payload({ projectId: id }),
};

/** Runs `channel`'s rule on `args`. Throws IpcInputError on a refusal, and for a channel with no rule. */
export const checkIpcArgs = (channel: string, args: unknown[]) => {
  const rule = Object.prototype.hasOwnProperty.call(IPC_INPUT_RULES, channel) ? IPC_INPUT_RULES[channel] : undefined;
  if (!rule) fail(`No input rule for "${channel}".`);
  (rule as ArgsRule)(args);
};

/**
 * Wraps a handler so its arguments are checked first. Throws at registration
 * for a channel with no rule.
 */
export const checkedHandler = <E, R>(channel: string, handler: (event: E, ...args: any[]) => R) => {
  if (!Object.prototype.hasOwnProperty.call(IPC_INPUT_RULES, channel)) {
    throw new Error(`ipc.ts: no input rule for "${channel}" in ipc-validate.ts.`);
  }
  const checked = (event: E, ...args: unknown[]): R => {
    checkIpcArgs(channel, args);
    return handler(event, ...args);
  };
  return Object.assign(checked, { [IPC_CHECKED]: channel });
};

/** Marks a handler made by `checkedHandler`, with its channel as the value. */
export const IPC_CHECKED = Symbol.for("forge.ipc.checked");

// ---------------------------------------------------------------------------
// Settings that name a program or an address.

/** http(s) only, with a host. Returns the value unchanged. */
export const assertHttpUrl = (value: string, label: string) => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return fail(`${label} is not a valid address.`);
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || !url.hostname) {
    fail(`${label} must start with http:// or https://.`);
  }
  return value;
};

/** A file name that is a Python interpreter: python, python3, python3.12, pythonw.exe, Python. */
const PYTHON_NAME = /^python(\d+(\.\d+)*)?w?(\.exe)?$/i;

/**
 * The Python the labs run, as chosen in Settings. The renderer sets it, so a
 * value it may change is accepted only when it is an absolute path to an
 * existing file whose name, both as written and once every link is followed,
 * is a Python interpreter's. That keeps "run this program" out of the
 * renderer's hands (SR-01) while still taking a real python3, a venv's
 * python, a Homebrew or framework build, or python.exe.
 */
export const checkPythonPath = (value: string, ops: { realpath?: (p: string) => string; isFile?: (p: string) => boolean } = {}) => {
  const realpath = ops.realpath ?? ((p: string) => fs.realpathSync(p));
  const isFile = ops.isFile ?? ((p: string) => fs.statSync(p).isFile());
  const refuse = (why: string) =>
    fail(`Python path refused: ${why}. Choose the python or python3 program itself, by its full path.`);
  if (typeof value !== "string" || !value.trim()) return refuse("it is empty");
  if (value.length > IPC_LIMITS.path || value.includes("\0")) return refuse("it is not a valid path");
  if (!path.isAbsolute(value)) return refuse("it is not a full path");
  if (value.split(/[\\/]/).includes("..")) return refuse("it contains \"..\"");
  if (!PYTHON_NAME.test(path.basename(value))) return refuse(`"${path.basename(value)}" is not a Python program`);
  let real: string;
  try {
    real = realpath(value);
    if (!isFile(real)) return refuse("it is not a file");
  } catch {
    return refuse("no such file");
  }
  if (!PYTHON_NAME.test(path.basename(real))) {
    return refuse(`it leads to "${path.basename(real)}", which is not a Python program`);
  }
  return value;
};
