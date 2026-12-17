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
  imageProvider?: "nano-banana" | "openai" | "local-sd-webui" | "mock";
  imageBaseUrl?: string;
  nanoBananaBin?: string;
  nanoBananaModel?: string;
  nanoBananaSize?: "512" | "1K" | "2K" | "4K";
  geminiApiKey?: string;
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
  if (!value || value.startsWith(ENCRYPTED_PREFIX) || !canEncrypt()) return value;
  return `${ENCRYPTED_PREFIX}${safeStorage.encryptString(value).toString("base64")}`;
};

export const revealLocalSecret = (value?: string) => {
  if (!value || !value.startsWith(ENCRYPTED_PREFIX)) return value;
  if (!canEncrypt()) return undefined;
  try {
    return safeStorage.decryptString(
      Buffer.from(value.slice(ENCRYPTED_PREFIX.length), "base64")
    );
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
    if (canEncrypt() && hasUnprotectedSecrets(stored)) {
      writeConfigFile(configPath, protectSecrets(config));
    }
    return config;
  } catch {
    return {};
  }
};

export const saveConfig = (config: AppConfig) => {
  const configPath = path.join(app.getPath("userData"), CONFIG_FILE);
  writeConfigFile(configPath, protectSecrets(config));
};
