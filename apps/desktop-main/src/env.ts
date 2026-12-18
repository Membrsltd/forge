import { app, safeStorage } from "electron";
import fs from "node:fs";
import path from "node:path";

export type AppConfig = {
  llmProvider?: "meridian" | "anthropic" | "openai" | "codex" | "omniroute";
  omnirouteBaseUrl?: string;
  omnirouteModel?: string;
  meridianBaseUrl?: string;
  meridianModel?: string;
  anthropicApiKey?: string;
  anthropicModel?: string;
  openaiApiKey?: string;
  openaiModel?: string;
  codexModel?: string;
  /** Optional key for a hosted OpenAI-compatible server chosen as "Local AI / another server". */
  omnirouteApiKey?: string;
  openaiImageModel?: string;
  useCheapestImageModel?: boolean;
  imageProvider?: "nano-banana" | "openai" | "local-sd-webui" | "grok" | "mock";
  imageBaseUrl?: string;
  nanoBananaBin?: string;
  nanoBananaModel?: string;
  nanoBananaSize?: "512" | "1K" | "2K" | "4K";
  geminiApiKey?: string;
  /**
   * Grok Imagine (images and concept videos): "cli" runs the person's own
   * signed-in Grok CLI headless; "api-key" uses grokApiKey against the xAI API.
   */
  grokAuth?: "cli" | "api-key";
  grokApiKey?: string;
  /** Where the Grok CLI is, when it is not on the PATH (or inside WSL on Windows). */
  grokBin?: string;
  autoExportOnComplete?: boolean;
  /** Ask GitHub once per launch whether a newer version exists. Default on. */
  checkForUpdates?: boolean;
  /** Online research: "off", "basic" (free public sources) or "web" (adds web search with searchApiKey). */
  researchMode?: "off" | "basic" | "browser" | "web";
  /** The person's own Tavily key, for "web" research. */
  searchApiKey?: string;
  /** Desktop app: show the research browser window while it works. On unless set to false. */
  researchBrowserVisible?: boolean;
  /** Let a second saved AI provider act as the independent critic in the critical review. */
  reviewWithSecondAi?: boolean;
  /** Override the Python interpreter the lab packs (RDKit, Vina) run on. */
  pythonPath?: string;
  autoExportFormat?: "zip" | "folder";
  autoExportSkipPdfWhenHeadless?: boolean;
  forceIpv4?: boolean;
  patentApiKey?: string;
  patentBaseUrl?: string;
  useMockAgents?: boolean;
  simulationEngine?: "auto" | "openai" | "mock" | "external" | "disabled";
  simulationBaseUrl?: string;
  simulationApiKey?: string;
  simulationModel?: string;
  simulationSearchMode?: "bounded" | "extended";
  simulationTimeBudgetMinutes?: number;
  simulationViabilityThreshold?: number;
  simulationTimeoutMs?: number;
  simulationGuaranteeMode?: boolean;
  simulationAllowFallbackModel?: boolean;
  simulationProfile?: "auto" | "general" | "hardware" | "biotech" | "energy" | "software" | "manufacturing" | "aerospace";
  simulationParameterFocus?: string;
  simulationParameterRanges?: string;
  simulationExternalProviderId?: string;
  trellisBaseUrl?: string;
  trellisApiKey?: string;
  trellisHfToken?: string;
  trellisModel?: string;
  trellisMode?: "auto" | "cpu" | "gpu";
  cadProvider?: "primitive" | "text-to-cad" | "trellis-2" | "disabled";
  /**
   * Autonomous explorer depth: "fast" (6×2 = 12 candidates, ~10 min),
   * "standard" (12×3 = 36, ~30 min) or "deep" (25×4 = 100, ~90 min).
   * Deep mode explores the solution space the way a Jarvis-style research
   * lab would — more compute for more real-world evidence per idea.
   */
  explorerDepth?: "fast" | "standard" | "deep";
  /**
   * Boltz-2 needs a multiple-sequence alignment for the protein, and the only
   * practical source is the public MMseqs2 server at colabfold.com — which means
   * the protein sequence leaves this computer. Off unless the person turns it
   * on, because an unpublished target sequence is exactly the kind of thing that
   * must never be uploaded silently. With this off, the deep-learning affinity
   * lab is skipped and classical docking (Vina, fully local) is used instead.
   */
  allowMsaServer?: boolean;
};

const CONFIG_FILE = "config.json";
const ENCRYPTED_PREFIX = "safe:v1:";
const SECRET_FIELDS = [
  "anthropicApiKey",
  "openaiApiKey",
  "omnirouteApiKey",
  "searchApiKey",
  "geminiApiKey",
  "grokApiKey",
  "patentApiKey",
  "simulationApiKey",
  "trellisApiKey",
  "trellisHfToken",
] as const satisfies readonly (keyof AppConfig)[];
/** What the renderer is shown in place of a stored secret, and sends back unchanged. */
export const SECRET_PLACEHOLDER = "••••••••";

/**
 * True when a service's address changed and the save brought no key of its own,
 * so the key on file belongs to the previous address and must not follow.
 *
 * @param offeredKey the key field exactly as the caller sent it: absent, empty,
 *   the masked placeholder, or something the person typed.
 */
export const staleKeyForChangedAddress = (
  nextAddress: string | undefined,
  previousAddress: string | undefined,
  offeredKey: unknown
): boolean => {
  if (nextAddress === previousAddress) return false;
  const typedNewKey =
    typeof offeredKey === "string" && offeredKey !== "" && offeredKey !== SECRET_PLACEHOLDER;
  return !typedNewKey;
};

// ---------------------------------------------------------------------------
// Keeping keys out of text (SR-65).
//
// A key is sent to its server, and servers answer errors with text the app
// passes on: into the error the renderer sees, the job log, the report row,
// status events and log lines, and from there into exported bundles. A server
// that repeats the request back (FastAPI's default 422 puts the request body in
// "input"; debugging proxies echo headers) or a program that prints the key it
// was given would put the key in all of those. So every key value this process
// has read, saved or been given is remembered here, and text on its way to any
// of those places has each one replaced by SECRET_PLACEHOLDER. A key stays
// remembered after it is removed from settings, so it is still scrubbed later.

/** Shorter values are not treated as keys: replacing them would mangle ordinary text. */
const MIN_SECRET_LENGTH = 8;
const knownSecrets = new Set<string>();
/** Keys the app may read from its environment (Guided setup, setup.ts). */
const ENV_SECRET_NAMES = ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY"] as const;

export const rememberSecret = (value: unknown) => {
  if (typeof value !== "string") return;
  const trimmed = value.trim();
  if (trimmed.length < MIN_SECRET_LENGTH || trimmed === SECRET_PLACEHOLDER || trimmed.startsWith(ENCRYPTED_PREFIX)) {
    return;
  }
  knownSecrets.add(trimmed);
};

const rememberConfigSecrets = (config: AppConfig) => {
  const record = config as Record<string, unknown>;
  for (const field of SECRET_FIELDS) rememberSecret(record[field]);
};

/** Every spelling of every known key that can appear in text: as is, URL-encoded, and JSON-escaped. Longest first. */
const secretSpellings = (): string[] => {
  for (const name of ENV_SECRET_NAMES) rememberSecret(process.env[name]);
  const spellings = new Set<string>();
  for (const secret of knownSecrets) {
    spellings.add(secret);
    spellings.add(encodeURIComponent(secret));
    spellings.add(JSON.stringify(secret).slice(1, -1));
  }
  return [...spellings].sort((a, b) => b.length - a.length);
};

const replaceSpellings = (text: string, spellings: string[]) => {
  let out = text;
  for (const spelling of spellings) {
    if (out.includes(spelling)) out = out.split(spelling).join(SECRET_PLACEHOLDER);
  }
  return out;
};

/** The text with every known key replaced by SECRET_PLACEHOLDER. */
export const scrubSecrets = (text: string): string => {
  if (typeof text !== "string" || !text) return text;
  return replaceSpellings(text, secretSpellings());
};

/**
 * A copy of a reply, event or error with every known key replaced in its text.
 * Plain objects and arrays are copied; an Error keeps its identity and fields,
 * with its message and stack scrubbed. Buffers, dates and other class instances
 * are passed through unchanged.
 */
export const scrubSecretsDeep = <T>(value: T): T => {
  const spellings = secretSpellings();
  if (spellings.length === 0) return value;
  const copies = new WeakMap<object, unknown>();
  const walk = (item: unknown): unknown => {
    if (typeof item === "string") return replaceSpellings(item, spellings);
    if (!item || typeof item !== "object") return item;
    if (copies.has(item)) return copies.get(item);
    if (item instanceof Error) {
      copies.set(item, item);
      item.message = replaceSpellings(item.message, spellings);
      if (typeof item.stack === "string") item.stack = replaceSpellings(item.stack, spellings);
      return item;
    }
    if (Array.isArray(item)) {
      const copy: unknown[] = [];
      copies.set(item, copy);
      for (const entry of item) copy.push(walk(entry));
      return copy;
    }
    const prototype = Object.getPrototypeOf(item);
    if (prototype !== Object.prototype && prototype !== null) return item;
    const copy: Record<string, unknown> = {};
    copies.set(item, copy);
    for (const [key, entry] of Object.entries(item)) copy[key] = walk(entry);
    return copy;
  };
  return walk(value) as T;
};
/**
 * Fields older builds stored that no longer exist. licenseKey held the licence
 * before the licence gate was removed (1b31a2f); an old config.json may still
 * have it, and it is never shown to the renderer.
 */
const RETIRED_SECRET_FIELDS = ["licenseKey"] as const;

export const redactConfigSecrets = (config: AppConfig): AppConfig => {
  const redacted = { ...config } as Record<string, unknown>;
  for (const field of RETIRED_SECRET_FIELDS) delete redacted[field];
  for (const field of SECRET_FIELDS) {
    const value = redacted[field];
    if (typeof value === "string" && value) redacted[field] = SECRET_PLACEHOLDER;
  }
  return redacted as AppConfig;
};

export const mergeConfigSecrets = (incoming: AppConfig, current: AppConfig): AppConfig => {
  const merged = { ...incoming } as Record<string, unknown>;
  const existing = current as Record<string, unknown>;
  for (const field of SECRET_FIELDS) {
    if (merged[field] === undefined || merged[field] === SECRET_PLACEHOLDER) {
      merged[field] = existing[field];
    }
  }
  return merged as AppConfig;
};

const canEncrypt = () => {
  try {
    return safeStorage.isEncryptionAvailable();
  } catch {
    return false;
  }
};

export const protectLocalSecret = (value?: string) => {
  rememberSecret(value);
  if (!value || value.startsWith(ENCRYPTED_PREFIX) || !canEncrypt()) return value;
  return `${ENCRYPTED_PREFIX}${safeStorage.encryptString(value).toString("base64")}`;
};

export const revealLocalSecret = (value?: string) => {
  if (!value || !value.startsWith(ENCRYPTED_PREFIX)) {
    rememberSecret(value);
    return value;
  }
  if (!canEncrypt()) return undefined;
  try {
    const revealed = safeStorage.decryptString(
      Buffer.from(value.slice(ENCRYPTED_PREFIX.length), "base64")
    );
    rememberSecret(revealed);
    return revealed;
  } catch {
    return undefined;
  }
};

const writeConfigFile = (configPath: string, config: AppConfig) => {
  const directory = path.dirname(configPath);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const temporaryPath = `${configPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temporaryPath, JSON.stringify(config, null, 2), { mode: 0o600 });
  fs.renameSync(temporaryPath, configPath);
  fs.chmodSync(configPath, 0o600);
};

const protectSecrets = (config: AppConfig) => {
  const protectedConfig = { ...config } as Record<string, unknown>;
  if (!canEncrypt()) return protectedConfig as AppConfig;
  for (const field of SECRET_FIELDS) {
    const value = protectedConfig[field];
    if (typeof value !== "string") continue;
    protectedConfig[field] = protectLocalSecret(value);
  }
  return protectedConfig as AppConfig;
};

const revealSecrets = (config: AppConfig) => {
  const revealedConfig = { ...config } as Record<string, unknown>;
  for (const field of SECRET_FIELDS) {
    const value = revealedConfig[field];
    if (typeof value !== "string") continue;
    const revealed = revealLocalSecret(value);
    if (revealed === undefined) delete revealedConfig[field];
    else revealedConfig[field] = revealed;
  }
  return revealedConfig as AppConfig;
};

const hasUnprotectedSecrets = (config: AppConfig) => {
  const record = config as Record<string, unknown>;
  return SECRET_FIELDS.some((field) => {
    const value = record[field];
    return typeof value === "string" && value.length > 0 && !value.startsWith(ENCRYPTED_PREFIX);
  });
};

export const loadConfig = (): AppConfig => {
  const configPath = path.join(app.getPath("userData"), CONFIG_FILE);
  if (!fs.existsSync(configPath)) {
    return {};
  }
  const raw = fs.readFileSync(configPath, "utf8");
  try {
    const stored = JSON.parse(raw) as AppConfig;
    try {
      fs.chmodSync(configPath, 0o600);
    } catch {}
    const config = revealSecrets(stored);
    rememberConfigSecrets(config);
    if (canEncrypt() && hasUnprotectedSecrets(stored)) {
      writeConfigFile(configPath, protectSecrets(config));
    }
    return config;
  } catch {
    return {};
  }
};

export const saveConfig = (config: AppConfig) => {
  rememberConfigSecrets(config);
  const configPath = path.join(app.getPath("userData"), CONFIG_FILE);
  writeConfigFile(configPath, protectSecrets(config));
};
