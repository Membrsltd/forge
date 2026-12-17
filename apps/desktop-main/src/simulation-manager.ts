import { createOpenAIClient, testOpenAIConnection } from "./integrations/openai.js";
import { createLLMClient, resolveLlm, testLLMConnection, type LLMProvider } from "./integrations/llm.js";
import { runExternalSimulation } from "./integrations/simulationExternal.js";
import crypto from "node:crypto";
import type { ParsedIdeaInput, SimulationSummary } from "./db.js";

export type SimulationEngineId = "auto" | "openai" | "mock" | "external" | "disabled";
export type SimulationProfile =
  | "auto"
  | "general"
  | "hardware"
  | "biotech"
  | "energy"
  | "software"
  | "manufacturing"
  | "aerospace";

type SimulationEngine = {
  id: Exclude<SimulationEngineId, "auto">;
  label: string;
  run: (
    input: ParsedIdeaInput,
    options?: {
      onAttempt?: (message: string) => void;
      attempts?: number;
      previousAttempts?: { signature: string; label: string; approach: string }[];
      searchMode?: "bounded" | "extended";
      timeBudgetMs?: number;
      viabilityThreshold?: number;
      guaranteeMode?: boolean;
      targetConfidence?: number;
      profile?: SimulationProfile;
      signal?: AbortSignal;
      allowFallbackModel?: boolean;
      parameterSweepFocus?: string;
      parameterSweepRanges?: string[];
    }
  ) => Promise<SimulationSummary>;
};

type SimulationAttemptInput = {
  label?: string;
  hypothesis?: string;
  approach?: string;
  viability?: number;
  blockers?: string[];
  nextSteps?: string[];
};

type SimulationMaterial = {
  item: string;
  quantity: string;
  notes?: string;
  criticality?: "low" | "medium" | "high";
};

const clampConfidence = (value: number) =>
  Math.max(0, Math.min(100, Math.round(value)));

const truncate = (value: string, max: number) => {
  if (!value) {
    return "";
  }
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
};

const limitList = (items: string[], maxItems: number, maxChars: number) =>
  items.slice(0, maxItems).map((item) => truncate(item, maxChars));

const isTimeoutError = (error: unknown) => {
  if (!error || typeof error !== "object") {
    return false;
  }
  const name = "name" in error ? String((error as { name?: unknown }).name) : "";
  const message =
    "message" in error ? String((error as { message?: unknown }).message) : "";
  return name === "TimeoutError" || message.toLowerCase().includes("timed out");
};

/**
 * A cancelled run ends as a cancellation, never as a result: the caller saves
 * a result over the report's last one and marks the job finished. Checked by
 * name, so an AbortError made in another realm still counts.
 */
const cancelled = () => Object.assign(new Error("The simulation was cancelled."), { name: "AbortError" });
const isAbortError = (error: unknown) =>
  Boolean(error && typeof error === "object" && (error as { name?: unknown }).name === "AbortError");

/** A pause that a cancel ends at once (it used to run to the end, up to 9 seconds). */
const delay = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(cancelled());
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(cancelled());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });

const isNetworkError = (error: unknown) => {
  if (!error || typeof error !== "object") {
    return false;
  }
  const name = "name" in error ? String((error as { name?: unknown }).name) : "";
  const message =
    "message" in error ? String((error as { message?: unknown }).message) : "";
  return (
    name === "NetworkError" ||
    message.toLowerCase().includes("fetch failed") ||
    message.toLowerCase().includes("network")
  );
};

const parseJsonFromResponse = <T>(response: string): T => {
  let parsedJson = response;
  const firstBrace = response.indexOf("{");
  const lastBrace = response.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
    parsedJson = response.slice(firstBrace, lastBrace + 1);
  }
  return JSON.parse(parsedJson) as T;
};

const extractFindings = (text: string) => {
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const bulletLines = lines
    .filter((line) => /^(-|\*|•|\d+\.)\s+/.test(line))
    .map((line) => line.replace(/^(-|\*|•|\d+\.)\s+/, "").trim())
    .filter(Boolean);
  if (bulletLines.length > 0) {
    return bulletLines.slice(0, 6);
  }
  const sentences = text
    .split(/(?<=[.!?])\s+/)
    .map((line) => line.trim())
    .filter(Boolean);
  return sentences.slice(1, 4);
};

const normalizeSweepRanges = (ranges?: string[]) => {
  if (!Array.isArray(ranges)) {
    return [];
  }
  return ranges
    .flatMap((entry) => entry.split(/\r?\n|,/))
    .map((entry) => entry.trim())
    .filter(Boolean)
    .slice(0, 12);
};

const parseSweepRangeEntry = (entry: string) => {
  const parts = entry.split(":");
  if (parts.length > 1) {
    const name = parts.shift()?.trim() ?? "";
    const range = parts.join(":").trim();
    return { name: name || entry.trim(), range: range || "TBD" };
  }
  return { name: entry.trim(), range: "TBD" };
};

const buildFallbackSimulation = (response: string): SimulationSummary => {
  const trimmed = response.trim();
  const summaryText =
    trimmed.split("\n").find((line) => line.trim().length > 0) ??
    "Simulation output returned unstructured text.";
  const summary = summaryText.length > 240 ? `${summaryText.slice(0, 237)}...` : summaryText;
  const findings = extractFindings(trimmed);
  return {
    summary: `Unstructured simulation response: ${summary}`,
    findings,
    confidence: 50,
  };
};

const buildAttemptSignature = (label: string, approach: string) => {
  const normalized = `${label}::${approach}`.toLowerCase().trim();
  return crypto.createHash("sha256").update(normalized).digest("hex");
};

const runSimulationWithLLM = async (
  parsed: ParsedIdeaInput,
  apiKey: string,
  model?: string,
  signal?: AbortSignal,
  options?: {
    onAttempt?: (message: string) => void;
    attempts?: number;
    previousAttempts?: { signature: string; label: string; approach: string }[];
    searchMode?: "bounded" | "extended";
    timeBudgetMs?: number;
    viabilityThreshold?: number;
    timeoutMs?: number;
    guaranteeMode?: boolean;
    targetConfidence?: number;
    profile?: SimulationProfile;
    allowFallbackModel?: boolean;
    parameterSweepFocus?: string;
    parameterSweepRanges?: string[];
    provider?: LLMProvider;
    baseUrl?: string;
  }
): Promise<SimulationSummary> => {
  const guaranteeMode = Boolean(options?.guaranteeMode);
  const timeBudgetMs = options?.timeBudgetMs ?? 0;
  const networkRetryBudgetMs = timeBudgetMs > 0 ? timeBudgetMs : guaranteeMode ? 180000 : 0;
  const provider: LLMProvider = options?.provider ?? "meridian";
  const fallbackModel =
    provider === "codex"
      ? model
      : provider === "meridian"
      ? "claude-haiku-4-5"
      : provider === "anthropic"
        ? "claude-haiku-4-5-20251001"
        : "gpt-4o-mini";
  const client = createLLMClient({
    provider,
    apiKey,
    model,
    baseUrl: options?.baseUrl,
    signal,
    timeoutMs: options?.timeoutMs ?? 90000,
    retries: guaranteeMode ? 1 : 2,
  });
  const fallbackClient = createLLMClient({
    provider,
    apiKey,
    model: fallbackModel,
    baseUrl: options?.baseUrl,
    signal,
    timeoutMs: options?.timeoutMs ?? 90000,
    retries: 1,
  });
  const maxTokens = guaranteeMode ? 2600 : 3000;
  const text = [parsed.title, parsed.summary, ...(parsed.constraints ?? []), ...(parsed.risks ?? [])]
    .join(" ")
    .toLowerCase();
  const isBiotech = /(medical|medic|drug|therapy|patient|clinic|diagnos|disease|cure|antidote|biotech|pharma|vaccine|genomic|bioengineer)/i.test(
    text
  );
  const isEnergy = /(energy|battery|power|grid|renewable|solar|wind|hydrogen|fuel cell|storage|thermal)/i.test(
    text
  );
  const isSoftware = /(software|app|platform|api|algorithm|ai|ml|data|cloud|saas|automation|model)/i.test(
    text
  );
  const isManufacturing = /(manufactur|factory|tooling|production|assembly|supply chain|molding|cnc|fabrication)/i.test(
    text
  );
  const isAerospace = /(aerospace|rocket|orbital|satellite|propulsion|space|avionics|launch)/i.test(
    text
  );

  const resolveProfile = (requested?: SimulationProfile): Exclude<SimulationProfile, "auto"> => {
    if (requested && requested !== "auto") {
      return requested;
    }
    if (isBiotech) {
      return "biotech";
    }
    if (isAerospace) {
      return "aerospace";
    }
    if (isEnergy) {
      return "energy";
    }
    if (isManufacturing) {
      return "manufacturing";
    }
    if (isSoftware) {
      return "software";
    }
    return "hardware";
  };

  const profile = resolveProfile(options?.profile ?? "auto");
  const allowFallbackModel = Boolean(options?.allowFallbackModel);
  const attemptFocusLibrary: Record<
    Exclude<SimulationProfile, "auto">,
    { label: string; focus: string }[]
  > = {
    general: [
      {
        label: "Mechanism path",
        focus: "Validate the core mechanism in real-world conditions.",
      },
      {
        label: "Materials path",
        focus: "Identify viable materials/components and availability constraints.",
      },
      {
        label: "Manufacturing path",
        focus: "Check manufacturability, assembly flow, and tolerance stack-up.",
      },
      {
        label: "Reliability path",
        focus: "Stress durability, safety, and maintenance requirements.",
      },
    ],
    hardware: [
      {
        label: "Mechanism path",
        focus: "Validate core physical mechanism and functional feasibility.",
      },
      {
        label: "Materials path",
        focus: "Identify alternative materials/components to reduce constraints.",
      },
      {
        label: "Manufacturing path",
        focus: "Simplify assembly and production viability with real-world constraints.",
      },
      {
        label: "Integration path",
        focus: "Check sensors, power, controls, and system integration risks.",
      },
      {
        label: "Reliability path",
        focus: "Assess stress conditions, lifecycle wear, and maintenance demands.",
      },
    ],
    biotech: [
      {
        label: "Compound screen",
        focus: "Identify viable compound classes and a screening workflow.",
      },
      {
        label: "Delivery path",
        focus: "Assess delivery mechanism, dosage, and targeting constraints.",
      },
      {
        label: "Safety & efficacy",
        focus: "Evaluate toxicity risks, side effects, and trial pathways.",
      },
      {
        label: "Regulatory path",
        focus: "Map regulatory checkpoints, compliance, and validation steps.",
      },
      {
        label: "Scale-up path",
        focus: "Assess manufacturing scale-up, stability, and supply constraints.",
      },
    ],
    energy: [
      {
        label: "Energy balance",
        focus: "Validate energy balance, efficiency, and realistic output ranges.",
      },
      {
        label: "Thermal management",
        focus: "Assess thermal limits, cooling needs, and safety margins.",
      },
      {
        label: "Storage & delivery",
        focus: "Check storage medium, delivery systems, and degradation risks.",
      },
      {
        label: "Regulatory path",
        focus: "Identify compliance requirements and certification milestones.",
      },
      {
        label: "Cost & supply",
        focus: "Evaluate supply chain availability and cost realism at scale.",
      },
    ],
    software: [
      {
        label: "Algorithm path",
        focus: "Validate algorithmic feasibility, accuracy, and model constraints.",
      },
      {
        label: "Data path",
        focus: "Check data availability, quality, and privacy constraints.",
      },
      {
        label: "Infrastructure path",
        focus: "Assess scaling, latency, and deployment requirements.",
      },
      {
        label: "Security path",
        focus: "Evaluate security, compliance, and risk mitigations.",
      },
      {
        label: "Adoption path",
        focus: "Assess usability, workflow integration, and adoption friction.",
      },
    ],
    manufacturing: [
      {
        label: "Process path",
        focus: "Validate process flow, cycle time, and yield constraints.",
      },
      {
        label: "Tooling path",
        focus: "Assess tooling needs, fixtures, and cost to establish production.",
      },
      {
        label: "Quality path",
        focus: "Check quality controls, metrology, and compliance standards.",
      },
      {
        label: "Supply chain",
        focus: "Validate supplier availability, lead times, and logistics.",
      },
      {
        label: "Cost realism",
        focus: "Assess BOM cost, labor costs, and realistic margins.",
      },
    ],
    aerospace: [
      {
        label: "Propulsion path",
        focus: "Validate propulsion mechanism and thrust-to-weight feasibility.",
      },
      {
        label: "Structural path",
        focus: "Assess structural integrity, vibration, and materials limits.",
      },
      {
        label: "Guidance path",
        focus: "Evaluate controls, guidance, and avionics integration risks.",
      },
      {
        label: "Thermal path",
        focus: "Check thermal loads, insulation, and atmospheric constraints.",
      },
      {
        label: "Regulatory path",
        focus: "Map certifications, flight testing, and compliance gates.",
      },
    ],
  };
  const attemptFocuses = attemptFocusLibrary[profile] ?? attemptFocusLibrary.general;
  const validationPlanLibrary: Record<Exclude<SimulationProfile, "auto">, string[]> = {
    general: [
      "Define measurable success criteria and acceptance thresholds.",
      "Run a parameter sweep over key assumptions and operating conditions.",
      "Stage validation from lab tests to subsystem prototypes with safety reviews.",
    ],
    hardware: [
      "Validate materials performance under expected loads and tolerances.",
      "Prototype critical subsystems to confirm reliability and wear limits.",
      "Assess manufacturability and supply chain lead times early.",
    ],
    biotech: [
      "Define screening endpoints, assay reliability, and safety checkpoints.",
      "Validate delivery pathway feasibility with staged lab tests.",
      "Map regulatory milestones and required evidence packages.",
    ],
    energy: [
      "Validate energy balance with conservative safety margins.",
      "Test thermal management and degradation under real-world cycles.",
      "Confirm supply chain availability and cost constraints at scale.",
    ],
    software: [
      "Validate model performance with realistic datasets and edge cases.",
      "Run security and compliance reviews before deployment.",
      "Test scalability and latency under peak workloads.",
    ],
    manufacturing: [
      "Pilot a small production run to validate yield and quality controls.",
      "Verify tooling readiness and process repeatability.",
      "Stress-test supply chain and logistics timelines.",
    ],
    aerospace: [
      "Validate structural loads, vibration, and thermal margins in lab conditions.",
      "Confirm controls and avionics integration in a staged test harness.",
      "Review civilian regulatory constraints and safety certification pathways.",
    ],
  };

  const parameterSweepLibrary: Record<Exclude<SimulationProfile, "auto">, string[]> = {
    general: [
      "Key performance threshold vs. cost",
      "Operating environment ranges",
      "Component availability scenarios",
      "Failure modes and mitigation impact",
    ],
    hardware: [
      "Load limits vs. safety factor",
      "Tolerance stack-up vs. yield",
      "Material substitutions vs. performance",
      "Power budget vs. thermal margin",
    ],
    biotech: [
      "Dose response vs. safety margin",
      "Delivery efficiency vs. side effects",
      "Stability over shelf-life",
      "Regulatory pathway timelines",
    ],
    energy: [
      "Energy density vs. cycle life",
      "Thermal limits vs. efficiency",
      "Supply chain variability vs. cost",
      "Grid compatibility constraints",
    ],
    software: [
      "Accuracy vs. latency",
      "Data quality vs. performance",
      "Cost per inference vs. scale",
      "Security posture vs. usability",
    ],
    manufacturing: [
      "Yield vs. throughput",
      "Tooling cost vs. unit cost",
      "Supplier lead times vs. schedule",
      "Quality gates vs. scrap rate",
    ],
    aerospace: [
      "Thrust-to-weight vs. power draw",
      "Thermal margin vs. duty cycle",
      "Vibration tolerance vs. mass",
      "Control latency vs. stability",
    ],
  };

  const materialPlanLibrary: Record<Exclude<SimulationProfile, "auto">, SimulationMaterial[]> = {
    general: [
      { item: "Primary structural material", quantity: "TBD kg (prototype range)", criticality: "high" },
      { item: "Fasteners + joints", quantity: "TBD set", criticality: "medium" },
      { item: "Control electronics", quantity: "1–2 sets", criticality: "high" },
      { item: "Sensors + instrumentation", quantity: "TBD set", criticality: "medium" },
      { item: "Thermal insulation", quantity: "TBD panels", criticality: "medium" },
    ],
    hardware: [
      { item: "Structural frame (aluminum/composite)", quantity: "TBD kg", criticality: "high" },
      { item: "Power supply + regulators", quantity: "1–2 sets", criticality: "high" },
      { item: "Actuators + controls", quantity: "TBD set", criticality: "medium" },
      { item: "Protective enclosure", quantity: "1 set", criticality: "medium" },
      { item: "Fasteners + connectors", quantity: "TBD set", criticality: "low" },
    ],
    biotech: [
      { item: "Active compounds (screening library)", quantity: "TBD batches", criticality: "high" },
      { item: "Delivery medium", quantity: "TBD liters", criticality: "high" },
      { item: "Assay reagents + controls", quantity: "TBD kits", criticality: "medium" },
      { item: "Lab consumables", quantity: "TBD units", criticality: "low" },
      { item: "Safety containment materials", quantity: "TBD set", criticality: "high" },
    ],
    energy: [
      { item: "Energy storage medium", quantity: "TBD kg/liters", criticality: "high" },
      { item: "Thermal management materials", quantity: "TBD panels", criticality: "high" },
      { item: "Power electronics", quantity: "1–2 sets", criticality: "medium" },
      { item: "Structural enclosure", quantity: "1 set", criticality: "medium" },
      { item: "Sensors + safety interlocks", quantity: "TBD set", criticality: "medium" },
    ],
    software: [
      { item: "Training datasets", quantity: "TBD records", criticality: "high" },
      { item: "Inference infrastructure", quantity: "TBD compute-hours", criticality: "high" },
      { item: "Security tooling", quantity: "TBD licenses", criticality: "medium" },
      { item: "Monitoring + logging", quantity: "TBD services", criticality: "medium" },
      { item: "Backup + recovery", quantity: "TBD storage", criticality: "low" },
    ],
    manufacturing: [
      { item: "Tooling + fixtures", quantity: "TBD sets", criticality: "high" },
      { item: "Raw materials", quantity: "TBD kg", criticality: "high" },
      { item: "Quality metrology tools", quantity: "1–2 sets", criticality: "medium" },
      { item: "Assembly consumables", quantity: "TBD units", criticality: "low" },
      { item: "Packaging + logistics", quantity: "TBD units", criticality: "low" },
    ],
    aerospace: [
      { item: "High-temp structural composite", quantity: "TBD kg", criticality: "high" },
      { item: "Thermal insulation + shielding", quantity: "TBD panels", criticality: "high" },
      { item: "Power delivery modules", quantity: "1–2 sets", criticality: "high" },
      { item: "Avionics + control electronics", quantity: "1–2 sets", criticality: "high" },
      { item: "Sensors + telemetry", quantity: "TBD set", criticality: "medium" },
    ],
  };

  const buildValidationPlan = () => {
    const basePlan = [
      "Document key assumptions and define measurable pass/fail metrics.",
      "Run sensitivity analysis across the highest-impact variables.",
      "Set a staged test plan from component tests to integrated prototype.",
    ];
    const profilePlan = validationPlanLibrary[profile] ?? validationPlanLibrary.general;
    const combined = [...basePlan, ...profilePlan];
    return combined.filter(Boolean).slice(0, 8);
  };

  const buildParameterSweep = () => {
    const profilePlan = parameterSweepLibrary[profile] ?? parameterSweepLibrary.general;
    const defaults = [
      "Budget variance vs. feasibility",
      "Supplier availability vs. schedule",
    ];
    const customFocus = options?.parameterSweepFocus?.trim();
    const customRanges = normalizeSweepRanges(options?.parameterSweepRanges);
    const customEntries: string[] = [];
    if (customFocus) {
      customEntries.push(`Focus: ${customFocus}`);
    }
    if (customRanges.length) {
      customEntries.push(
        ...customRanges.map((entry) => `Range: ${entry}`)
      );
    }
    return [...customEntries, ...profilePlan, ...defaults].slice(0, 8);
  };

  const buildParameterSweepDetails = () => {
    const focus = options?.parameterSweepFocus?.trim();
    const ranges = normalizeSweepRanges(options?.parameterSweepRanges).map(parseSweepRangeEntry);
    if (!focus && ranges.length === 0) {
      return undefined;
    }
    return {
      focus: focus || undefined,
      ranges: ranges.length ? ranges : undefined,
    };
  };

  const buildMaterialPlan = () => {
    const plan = materialPlanLibrary[profile] ?? materialPlanLibrary.general;
    return plan.map((item) => ({
      ...item,
      notes: item.notes ?? "Estimate ranges; validate with vendors and lab tests.",
    }));
  };

  const buildActionPlan = (inputs: {
    recommendedPath?: string;
    validationPlan: string[];
    parameterSweep: string[];
    materials: SimulationMaterial[];
  }) => {
    const steps: string[] = [];
    steps.push("Define success criteria, safety constraints, and pass/fail thresholds.");
    if (inputs.materials.length > 0) {
      steps.push("Confirm material availability and vendor lead times from the BOM.");
    }
    if (inputs.recommendedPath) {
      steps.push(`Prototype the top path at low fidelity: ${truncate(inputs.recommendedPath, 140)}`);
    }
    if (inputs.parameterSweep.length > 0) {
      steps.push(`Run a parameter sweep: ${inputs.parameterSweep.slice(0, 2).join(" • ")}`);
    }
    if (inputs.validationPlan.length > 0) {
      steps.push(`Execute validation plan: ${inputs.validationPlan.slice(0, 2).join(" • ")}`);
    }
    steps.push("Review results with domain experts and iterate before full-scale build.");
    return steps.slice(0, 6);
  };

  const buildTestMatrix = (
    attempts: Array<NonNullable<SimulationSummary["attempts"]>[number]>,
    threshold: number
  ): SimulationSummary["testMatrix"] => {
    if (attempts.length === 0) {
      return [];
    }
    return attempts.slice(0, 8).map((attempt) => {
      const status =
        attempt.viability >= threshold
          ? "pass"
          : attempt.viability >= threshold - 12
            ? "hold"
            : "fail";
      return {
        label: attempt.label,
        viability: attempt.viability,
        status,
        notes: attempt.blockers?.[0],
      };
    });
  };

  const buildFailureModes = (
    attempts: Array<NonNullable<SimulationSummary["attempts"]>[number]>
  ): SimulationSummary["failureModes"] => {
    const blockers = attempts.flatMap((attempt) => attempt.blockers ?? []);
    const unique = new Map<string, string>();
    for (const blocker of blockers) {
      const trimmed = blocker.trim();
      if (!trimmed) {
        continue;
      }
      const key = trimmed.toLowerCase();
      if (!unique.has(key)) {
        unique.set(key, trimmed);
      }
    }
    const prioritized = Array.from(unique.values()).slice(0, 6);
    return prioritized.map((item) => {
      const lower = item.toLowerCase();
      const severity =
        /(safety|regulator|compliance|critical|hazard|legal)/i.test(lower)
          ? "high"
          : /(supply|manufactur|integration|thermal|power|cost|reliab)/i.test(lower)
            ? "medium"
            : "low";
      return { title: item, severity };
    });
  };

  const buildScenarioHeatmap = (
    attempts: Array<NonNullable<SimulationSummary["attempts"]>[number]>
  ): SimulationSummary["scenarioHeatmap"] => {
    if (attempts.length === 0) {
      return undefined;
    }
    const categories = [
      { name: "Mechanism", match: /mechanism|propulsion|performance/i },
      { name: "Materials", match: /material|composite|alloy/i },
      { name: "Manufacturing", match: /manufactur|assembly|tolerance/i },
      { name: "Integration", match: /integration|control|avionics|software/i },
      { name: "Reliability", match: /reliab|durab|lifecycle|maintenance/i },
      { name: "Compliance", match: /regulat|compliance|safety|cert/i },
      { name: "Supply chain", match: /supply|vendor|lead time/i },
      { name: "Cost", match: /cost|budget|capex|opex/i },
    ];
    const rows: string[] = [];
    const values: number[][] = [];
    for (const category of categories) {
      const matched = attempts.filter(
        (attempt) =>
          category.match.test(attempt.label) ||
          category.match.test(attempt.approach) ||
          category.match.test(attempt.hypothesis)
      );
      if (matched.length === 0) {
        continue;
      }
      const avgViability =
        matched.reduce((sum, attempt) => sum + attempt.viability, 0) / matched.length;
      const blockerCount = matched.reduce(
        (sum, attempt) => sum + (attempt.blockers?.length ?? 0),
        0
      );
      const riskScore = clampConfidence(blockerCount * 15 + (100 - avgViability) * 0.4);
      rows.push(category.name);
      values.push([clampConfidence(avgViability), clampConfidence(riskScore)]);
    }
    if (rows.length === 0) {
      return undefined;
    }
    return {
      rows,
      cols: ["Viability", "Risk"],
      values,
    };
  };

  const buildRealityGap = (
    inputs: {
      assumptions: string[];
      risks: string[];
      attempts: Array<NonNullable<SimulationSummary["attempts"]>[number]>;
      success: boolean;
      targetConfidence: number;
    }
  ): SimulationSummary["realityGap"] => {
    const blockersCount = inputs.attempts.reduce(
      (sum, attempt) => sum + (attempt.blockers?.length ?? 0),
      0
    );
    const score = clampConfidence(
      inputs.assumptions.length * 6 +
        inputs.risks.length * 7 +
        blockersCount * 5 +
        (inputs.success ? 0 : 12) +
        (inputs.targetConfidence >= 90 ? 6 : 0)
    );
    const label = score >= 70 ? "Wide gap" : score >= 40 ? "Moderate gap" : "Narrow gap";
    const drivers: string[] = [];
    if (inputs.assumptions.length) {
      drivers.push(`${inputs.assumptions.length} assumptions still unvalidated`);
    }
    if (inputs.risks.length) {
      drivers.push(`${inputs.risks.length} risk flags to mitigate`);
    }
    if (blockersCount) {
      drivers.push(`${blockersCount} blockers raised during simulations`);
    }
    if (!inputs.success) {
      drivers.push("No path reached the confidence target yet");
    }
    return {
      score,
      label,
      drivers: drivers.slice(0, 4),
    };
  };

  const normalizeMaterialPlan = (value: unknown): SimulationMaterial[] => {
    if (!Array.isArray(value)) {
      return [];
    }
    const normalized: SimulationMaterial[] = [];
    for (const entry of value) {
      if (!entry || typeof entry !== "object") {
        continue;
      }
      const record = entry as Record<string, unknown>;
      const item = typeof record.item === "string" ? record.item.trim() : "";
      if (!item) {
        continue;
      }
      const quantity = typeof record.quantity === "string" ? record.quantity.trim() : "TBD";
      const notes = typeof record.notes === "string" ? record.notes.trim() : undefined;
      const criticality =
        record.criticality === "low" ||
        record.criticality === "medium" ||
        record.criticality === "high"
          ? record.criticality
          : undefined;
      normalized.push({ item, quantity: quantity || "TBD", notes, criticality });
    }
    return normalized;
  };

  const requestMaterialPlan = async (bestAttempt?: SimulationAttemptInput | null) => {
    const seedLabel = bestAttempt?.label ?? "Primary concept";
    const seedApproach = bestAttempt?.approach ?? "High-level feasibility path";
    const ideaSummary = truncate(parsed.summary, 500);
    const constraintText = limitList(parsed.constraints ?? [], 6, 120).join(", ");
    const environmentText = limitList(parsed.environment ?? [], 5, 120).join(", ");
    const materialPrompt = `You are drafting a high-level bill of materials for a civilian, non-weaponized invention. Return JSON only with schema:
{
  "materials": [
    {"item": string, "quantity": string, "notes": string, "criticality": "low" | "medium" | "high"}
  ]
}
Provide rough quantity ranges (not exact specs). Avoid step-by-step build instructions, formulas, or weaponization details. Keep items generic and safe for early feasibility planning.

Invention summary: ${ideaSummary}
Best approach label: ${seedLabel}
Best approach summary: ${truncate(seedApproach, 240)}
Constraints: ${constraintText || "none"}
Environment: ${environmentText || "none"}`;

    const tryClient = async (targetClient: typeof client) => {
      const response = await targetClient.chat(
        [
          { role: "system", content: "Return only JSON." },
          { role: "user", content: materialPrompt },
        ],
        { signal, maxTokens: 1800 }
      );
      const parsed = parseJsonFromResponse<{ materials?: SimulationMaterial[] }>(response);
      return normalizeMaterialPlan(parsed.materials);
    };

    try {
      const materials = await tryClient(client);
      if (materials.length > 0) {
        return materials;
      }
    } catch (error) {
      // Cancelled while asking: not a reason to fall back to the built-in plan.
      if (signal?.aborted) throw isAbortError(error) ? error : cancelled();
      const message = error instanceof Error ? error.message : "";
      if (allowFallbackModel && (message.includes("OpenAI response missing content") || message.includes("OpenAI refused"))) {
        try {
          const materials = await tryClient(fallbackClient);
          if (materials.length > 0) {
            return materials;
          }
        } catch {
          // Fall through to heuristic plan.
        }
      }
    }
    return buildMaterialPlan();
  };

  const attemptsToRun = attemptFocuses.slice(0, options?.attempts ?? attemptFocuses.length);
  const attempts: Array<NonNullable<SimulationSummary["attempts"]>[number]> = [];
  let usableAttempts = 0;
  const timeline: NonNullable<SimulationSummary["timeline"]> = [];
  const previousAttempts = options?.previousAttempts ?? [];
  const previousSignatures = new Set(previousAttempts.map((item) => item.signature));
  const searchMode = guaranteeMode ? "extended" : options?.searchMode ?? "bounded";
  const targetConfidence = clampConfidence(options?.targetConfidence ?? options?.viabilityThreshold ?? 90);
  const viabilityThreshold = targetConfidence;
  const startedAt = Date.now();
  const maxAttempts = searchMode === "extended" ? (guaranteeMode ? 60 : 20) : attemptsToRun.length;
  const maxIterations = searchMode === "extended" ? maxAttempts * 2 : maxAttempts * 2;
  const minimumAttempts = guaranteeMode ? Math.max(3, attemptsToRun.length) : 0;
  let bestViability = -1;
  let bestLabel = "";
  let bestApproach = "";

  const logAttempt = (message: string) => {
    if (options?.onAttempt) {
      options.onAttempt(message);
    }
  };

  logAttempt(
    "Simulation objective: find real-world viable paths using materials, manufacturing, regulatory, supply chain, cost, and validation constraints."
  );
  logAttempt(`Simulation library loaded: ${profile}.`);
  if (guaranteeMode) {
    logAttempt(
      `Guarantee mode active. Searching until ${targetConfidence}% confidence or time budget is reached.`
    );
  }

  const buildPreviousSummary = () =>
    previousAttempts
      .slice(0, 12)
      .map((item) => `- ${item.label}: ${item.approach}`)
      .join("\n");

  const shouldContinue = () => {
    if (searchMode !== "extended") {
      return attempts.length < maxAttempts;
    }
    if (timeBudgetMs > 0 && Date.now() - startedAt > timeBudgetMs) {
      return false;
    }
    if (guaranteeMode && attempts.length >= minimumAttempts && bestViability >= targetConfidence) {
      return false;
    }
    return attempts.length < maxAttempts;
  };

  let index = 0;
  let iterations = 0;
  while (shouldContinue() && iterations < maxIterations) {
    const seed =
      index < attemptsToRun.length
        ? attemptsToRun[index]
        : {
            label: `Exploration ${index + 1}`,
            focus: "Propose a new approach not listed in previous attempts.",
          };
    logAttempt(
      `Simulation testing ${seed.label}: ${seed.focus} (${index + 1}/${maxAttempts})`
    );
    logAttempt(
      "Running real-world checks: materials, manufacturability, compliance, supply chain, cost."
    );
    const previousSummary = buildPreviousSummary();
    const bestSummary = bestApproach
      ? `Current best (${bestViability}/100): ${bestLabel} — ${truncate(bestApproach, 180)}`
      : "Current best: none";
    const summary = truncate(parsed.summary, 500);
    const constraints = limitList(parsed.constraints ?? [], 6, 120).join(", ");
    const assumptions = limitList(parsed.assumptions ?? [], 5, 120).join(", ");
    const environment = limitList(parsed.environment ?? [], 5, 120).join(", ");
    const risks = limitList(parsed.risks ?? [], 4, 120).join(", ");
    const sweepFocus = options?.parameterSweepFocus?.trim();
    const sweepRanges = normalizeSweepRanges(options?.parameterSweepRanges);
    const sweepNote =
      sweepFocus || sweepRanges.length
        ? `Parameter sweep focus: ${sweepFocus || "unspecified"}${
            sweepRanges.length ? `; ranges: ${sweepRanges.join(", ")}` : ""
          }`
        : "";
    const basePrompt = `You are simulating feasibility for a civilian, non-weaponized invention. Provide a concise, non-sensitive engineering analysis without medical/legal advice. Do not include step-by-step build instructions, formulas, performance tuning, or weaponization details; stay at a high-level feasibility and validation view. Return JSON only with keys: label (string), hypothesis (string), approach (string), viability (0-100), blockers (string[]), nextSteps (string[]). Ground the approach in real-world constraints (materials, manufacturing, regulatory, supply chain) and include validation steps.\n\nFocus: ${seed.focus}\n\n${bestSummary}\nPreviously tested approaches (do not repeat):\n${previousSummary || "- none"}\n\nInvention summary: ${summary}\nConstraints: ${constraints}\nAssumptions: ${assumptions}\nEnvironment: ${environment}\nRisks: ${risks}\n${sweepNote ? `\n${sweepNote}` : ""}\n\nIf a best approach exists, propose a challenger or refined variant that would outperform it in real-world conditions.`;
    const reducedPrompt = `You are simulating feasibility for a civilian, non-weaponized invention. Provide a concise, non-sensitive engineering analysis without medical/legal advice. Do not include step-by-step build instructions, formulas, performance tuning, or weaponization details; stay at a high-level feasibility and validation view. Return JSON only with keys: label (string), hypothesis (string), approach (string), viability (0-100), blockers (string[]), nextSteps (string[]). Ground the approach in real-world constraints and include validation steps.\n\nFocus: ${seed.focus}\n\n${bestSummary}\nInvention summary: ${truncate(summary, 240)}\nConstraints: ${limitList(parsed.constraints ?? [], 3, 80).join(", ")}\nRisks: ${limitList(parsed.risks ?? [], 2, 80).join(", ")}\n${sweepNote ? `\n${sweepNote}` : ""}\n\nIf a best approach exists, propose a challenger or refined variant that would outperform it.`;
    const networkRetryLimit = guaranteeMode ? 3 : 2;
    const attemptChat = async () => {
      let prompt = basePrompt;
      let reducedUsed = false;
      let networkRetries = 0;
      let extendedRetryNotice = false;
      let fallbackUsed = false;
      while (true) {
        try {
          return await client.chat(
            [
              { role: "system", content: "Return only JSON." },
              { role: "user", content: prompt },
            ],
            { signal, maxTokens }
          );
        } catch (error) {
          if (signal?.aborted) {
            throw error;
          }
          const message = error instanceof Error ? error.message : "";
          if (
            message.includes("OpenAI response missing content") ||
            message.includes("OpenAI refused response")
          ) {
            if (!allowFallbackModel) {
              options?.onAttempt?.(
                "Primary model returned empty/blocked output. Adjust the simulation model or scope."
              );
              throw error;
            }
            if (!fallbackUsed) {
              fallbackUsed = true;
              options?.onAttempt?.(
                "Primary model returned empty/blocked output. Retrying with fallback model."
              );
              const fallbackPrompt = reducedUsed ? reducedPrompt : basePrompt;
              return await fallbackClient.chat(
                [
                  { role: "system", content: "Return only JSON." },
                  { role: "user", content: fallbackPrompt },
                ],
                { signal, maxTokens }
              );
            }
          }
          if (isTimeoutError(error) && !reducedUsed) {
            reducedUsed = true;
            prompt = reducedPrompt;
            options?.onAttempt?.(
              "Simulation request timed out. Retrying with reduced context."
            );
            continue;
          }
          if (isNetworkError(error)) {
            networkRetries += 1;
            const elapsed = Date.now() - startedAt;
            if (networkRetryBudgetMs > 0 && elapsed >= networkRetryBudgetMs) {
              throw new Error("Network error: time budget exhausted.");
            }
            if (!guaranteeMode && networkRetries > networkRetryLimit) {
              throw error;
            }
            if (guaranteeMode && networkRetries > networkRetryLimit && !extendedRetryNotice) {
              extendedRetryNotice = true;
              options?.onAttempt?.(
                "Network instability persists. Continuing retries within time budget."
              );
            } else if (!guaranteeMode) {
              options?.onAttempt?.(
                `Network instability detected. Retrying (${networkRetries}/${networkRetryLimit})...`
              );
            }
            const backoff = Math.min(9000, 1500 * networkRetries);
            await delay(backoff, signal);
            continue;
          }
          throw error;
        }
      }
    };

    const attemptStartedAt = Date.now();
    let response: string;
    try {
      response = await attemptChat();
      timeline.push({
        label: seed.label,
        durationMs: Date.now() - attemptStartedAt,
        status: "completed",
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Simulation attempt failed.";
      timeline.push({
        label: seed.label,
        durationMs: Date.now() - attemptStartedAt,
        status: "failed",
        notes: message,
      });
      throw error;
    }
    let parsedAttempt: SimulationAttemptInput | null = null;
    try {
      parsedAttempt = parseJsonFromResponse<SimulationAttemptInput>(response);
    } catch {
      parsedAttempt = null;
    }
    if (parsedAttempt && Number.isFinite(Number(parsedAttempt.viability))) {
      usableAttempts += 1;
    }
    const viability = clampConfidence(Number(parsedAttempt?.viability ?? 45));
    const attemptRecord = {
      label: parsedAttempt?.label ?? seed.label,
      hypothesis:
        parsedAttempt?.hypothesis ?? "Hypothesis not provided; needs refinement.",
      approach: parsedAttempt?.approach ?? response.trim().slice(0, 280),
      viability,
      blockers: Array.isArray(parsedAttempt?.blockers) ? parsedAttempt?.blockers ?? [] : [],
      nextSteps: Array.isArray(parsedAttempt?.nextSteps) ? parsedAttempt?.nextSteps ?? [] : [],
    };
    const signature = buildAttemptSignature(attemptRecord.label, attemptRecord.approach);
    if (previousSignatures.has(signature)) {
      logAttempt(`Skipped duplicate attempt: ${attemptRecord.label}`);
      index += 1;
      iterations += 1;
      continue;
    }
    previousSignatures.add(signature);
    attempts.push(attemptRecord);
    logAttempt(
      `Attempt ${attempts.length} result: ${attemptRecord.label} viability ${viability}/100`
    );
    logAttempt(`Hypothesis: ${truncate(attemptRecord.hypothesis, 220)}`);
    logAttempt(`Approach: ${truncate(attemptRecord.approach, 260)}`);
    if (attemptRecord.blockers.length > 0) {
      logAttempt(`Blockers: ${truncate(attemptRecord.blockers.join("; "), 200)}`);
    }
    if (attemptRecord.nextSteps.length > 0) {
      logAttempt(`Next steps: ${truncate(attemptRecord.nextSteps.join("; "), 200)}`);
    }
    if (viability > bestViability) {
      bestViability = viability;
      bestLabel = attemptRecord.label;
      bestApproach = attemptRecord.approach;
      logAttempt(`New top candidate: ${bestLabel} (${bestViability}/100).`);
    } else if (bestLabel) {
      logAttempt(`Compared against current best: ${bestLabel} (${bestViability}/100).`);
    }
    if (guaranteeMode && bestViability >= targetConfidence && attempts.length >= minimumAttempts) {
      logAttempt(`Target confidence ${targetConfidence}% reached.`);
      break;
    }
    index += 1;
    iterations += 1;
  }

  if (attempts.length === 0) {
    const validationPlan = buildValidationPlan();
    const parameterSweep = buildParameterSweep();
    const parameterSweepDetails = buildParameterSweepDetails();
    const materials = buildMaterialPlan();
    const realityGap = buildRealityGap({
      assumptions: parsed.assumptions ?? [],
      risks: parsed.risks ?? [],
      attempts: [],
      success: false,
      targetConfidence,
    });
    return {
      summary: "Simulation attempts were not generated.",
      findings: [],
      confidence: 0,
      attempts: [],
      success: false,
      validationPlan,
      parameterSweep,
      parameterSweepDetails,
      testMatrix: [],
      timeline,
      scenarioHeatmap: undefined,
      failureModes: [],
      realityGap,
      materials,
      actionPlan: buildActionPlan({ validationPlan, parameterSweep, materials }),
    };
  }

  if (usableAttempts === 0) {
    // The AI answered, but never in the requested format. That says nothing
    // about the idea, so report "not run" instead of scoring a made-up result.
    throw new Error("The AI did not return usable scenario results.");
  }

  const sorted = [...attempts].sort((a, b) => b.viability - a.viability);
  const best = sorted[0];
  const success = best.viability >= targetConfidence;
  const findings = [
    `Top path: ${best.label}.`,
    ...(best.nextSteps?.slice(0, 2) ?? []),
    ...(best.blockers?.slice(0, 2) ?? []),
  ].filter(Boolean);
  const materials = await requestMaterialPlan(best);
  const validationPlan = buildValidationPlan();
  const parameterSweep = buildParameterSweep();
  const parameterSweepDetails = buildParameterSweepDetails();
  const testMatrix = buildTestMatrix(attempts, targetConfidence);
  const scenarioHeatmap = buildScenarioHeatmap(attempts);
  const failureModes = buildFailureModes(attempts);
  const realityGap = buildRealityGap({
    assumptions: parsed.assumptions ?? [],
    risks: parsed.risks ?? [],
    attempts,
    success,
    targetConfidence,
  });
  const actionPlan = buildActionPlan({
    recommendedPath: success ? best.approach : undefined,
    validationPlan,
    parameterSweep,
    materials,
  });
  return {
    summary: success
      ? `Target confidence ${targetConfidence}% reached. Most viable path: ${best.label}. ${best.hypothesis}`
      : `No approach reached ${targetConfidence}% confidence after ${attempts.length} attempts${
          searchMode === "extended" && timeBudgetMs
            ? " within the time budget."
            : "."
        }`,
    findings,
    confidence: clampConfidence(best.viability),
    attempts,
    success,
    recommendedPath: success ? best.approach : undefined,
    validationPlan,
    parameterSweep,
    parameterSweepDetails,
    testMatrix,
    timeline,
    scenarioHeatmap,
    failureModes,
    realityGap,
    materials,
    actionPlan,
  };
};

const buildMockSimulation = (): SimulationSummary => ({
  summary: "Mock simulation summary (offline mode).",
  findings: [
    "Prototype feasibility assumed viable at small scale.",
    "Key risks: component sourcing and tolerance calibration.",
  ],
  confidence: 52,
  testMatrix: [
    {
      label: "Baseline mechanism check",
      viability: 52,
      status: "hold",
      notes: "Mock baseline assessment.",
    },
  ],
  timeline: [
    {
      label: "Mock simulation",
      durationMs: 1200,
      status: "completed",
    },
  ],
  scenarioHeatmap: {
    rows: ["Mechanism"],
    cols: ["Viability", "Risk"],
    values: [[52, 38]],
  },
  failureModes: [
    {
      title: "Component sourcing uncertainty",
      severity: "medium",
    },
  ],
  realityGap: {
    score: 48,
    label: "Moderate gap",
    drivers: ["Mock data only", "Assumptions not validated"],
  },
  validationPlan: [
    "Document key assumptions and define measurable pass/fail metrics.",
    "Run sensitivity analysis across the highest-impact variables.",
    "Stage validation from component tests to integrated prototype.",
  ],
  parameterSweep: [
    "Material availability vs. cost",
    "Performance vs. safety margin",
    "Thermal limits vs. duty cycle",
  ],
  materials: [
    {
      item: "Primary structural material",
      quantity: "TBD kg (prototype range)",
      criticality: "high",
      notes: "Estimate ranges; validate with vendors and lab tests.",
    },
    {
      item: "Control electronics",
      quantity: "1–2 sets",
      criticality: "high",
      notes: "Estimate ranges; validate with vendors and lab tests.",
    },
  ],
  actionPlan: [
    "Define success criteria and pass/fail thresholds.",
    "Confirm material availability and lead times.",
    "Build a low-fidelity prototype for core mechanism validation.",
    "Run a parameter sweep for key constraints.",
    "Execute validation tests and document results.",
    "Iterate before scaling up.",
  ],
});

const buildRestrictedSimulation = (): SimulationSummary => ({
  summary:
    "Simulation restricted by model safety policies. Providing high-level feasibility guidance only.",
  findings: [
    "Define pass/fail metrics and run staged validation before committing resources.",
    "Engage domain experts to assess safety, regulatory, and ethical constraints.",
  ],
  confidence: 35,
  testMatrix: [
    {
      label: "Safety policy fallback",
      viability: 35,
      status: "fail",
      notes: "Restricted output.",
    },
  ],
  timeline: [
    {
      label: "Safety fallback",
      durationMs: 900,
      status: "completed",
    },
  ],
  scenarioHeatmap: {
    rows: ["Compliance"],
    cols: ["Viability", "Risk"],
    values: [[35, 72]],
  },
  failureModes: [
    {
      title: "Safety policy restrictions",
      severity: "high",
    },
  ],
  realityGap: {
    score: 74,
    label: "Wide gap",
    drivers: ["Model restrictions applied", "High uncertainty"],
  },
  validationPlan: [
    "Document key assumptions and define measurable pass/fail metrics.",
    "Run sensitivity analysis across the highest-impact variables.",
    "Stage validation from component tests to integrated prototype.",
  ],
  parameterSweep: [
    "Performance target vs. cost",
    "Operating environment range",
    "Supply chain availability",
    "Safety margin vs. throughput",
  ],
  materials: [
    {
      item: "Primary structural material",
      quantity: "TBD (prototype range)",
      criticality: "high",
      notes: "Estimate ranges; validate with vendors and lab tests.",
    },
    {
      item: "Control electronics + sensors",
      quantity: "1–2 sets",
      criticality: "high",
      notes: "Estimate ranges; validate with vendors and lab tests.",
    },
  ],
  actionPlan: [
    "Clarify civilian scope and safety constraints.",
    "Define pass/fail metrics and acceptance tests.",
    "Gather high-level BOM ranges and feasibility inputs.",
    "Run staged validation with domain experts.",
    "Iterate before pursuing advanced prototypes.",
  ],
});

export const runSimulation = async (
  parsed: ParsedIdeaInput,
  config: {
    llmProvider?: "meridian" | "anthropic" | "openai" | "codex" | "omniroute";
    meridianBaseUrl?: string;
    meridianModel?: string;
    anthropicApiKey?: string;
    anthropicModel?: string;
    openaiApiKey?: string;
    openaiModel?: string;
    codexModel?: string;
    omnirouteBaseUrl?: string;
    omnirouteModel?: string;
    useMockAgents?: boolean;
    simulationEngine?: SimulationEngineId;
    simulationBaseUrl?: string;
    simulationApiKey?: string;
    simulationModel?: string;
    simulationSearchMode?: "bounded" | "extended";
    simulationTimeBudgetMinutes?: number;
    simulationViabilityThreshold?: number;
    simulationTimeoutMs?: number;
    simulationGuaranteeMode?: boolean;
    simulationAllowFallbackModel?: boolean;
    simulationProfile?: SimulationProfile;
    simulationParameterFocus?: string;
    simulationParameterRanges?: string;
  },
  options?: {
    signal?: AbortSignal;
    onAttempt?: (message: string) => void;
    attempts?: number;
    previousAttempts?: { signature: string; label: string; approach: string }[];
  }
): Promise<{ message: string; simulation: SimulationSummary }> => {
  const guaranteeMode = Boolean(config.simulationGuaranteeMode);
  const parameterSweepFocus = config.simulationParameterFocus?.trim() || undefined;
  const parameterSweepRanges = normalizeSweepRanges(
    config.simulationParameterRanges ? [config.simulationParameterRanges] : undefined
  );
  const llm = resolveLlm(config, { model: config.simulationModel });
  const engines: Record<Exclude<SimulationEngineId, "auto">, SimulationEngine> = {
    openai: {
      id: "openai",
      label:
        llm?.provider === "codex"
          ? "ChatGPT"
          : llm?.provider === "meridian"
            ? "Claude (Meridian)"
            : llm?.provider === "anthropic"
              ? "Claude"
              : llm?.provider === "omniroute"
                ? "Local AI"
                : "OpenAI",
      run: async (_input, engineOptions) => {
        if (!llm) {
          throw new Error("LLM unavailable (Codex / Meridian / Anthropic / OpenAI all missing).");
        }
        return runSimulationWithLLM(
          parsed,
          llm.apiKey,
          llm.model,
          engineOptions?.signal,
          {
            provider: llm.provider,
            baseUrl: llm.baseUrl,
            onAttempt: engineOptions?.onAttempt,
            attempts: engineOptions?.attempts,
            previousAttempts: engineOptions?.previousAttempts,
            searchMode: engineOptions?.searchMode ?? config.simulationSearchMode ?? "bounded",
            timeBudgetMs: engineOptions?.timeBudgetMs ?? (config.simulationTimeBudgetMinutes
              ? config.simulationTimeBudgetMinutes * 60_000
              : 0),
            viabilityThreshold: engineOptions?.viabilityThreshold ?? config.simulationViabilityThreshold,
            timeoutMs: config.simulationTimeoutMs,
            guaranteeMode: engineOptions?.guaranteeMode ?? config.simulationGuaranteeMode,
            targetConfidence: engineOptions?.targetConfidence ?? config.simulationViabilityThreshold,
            profile: engineOptions?.profile ?? config.simulationProfile,
            allowFallbackModel: engineOptions?.allowFallbackModel ?? config.simulationAllowFallbackModel,
            parameterSweepFocus,
            parameterSweepRanges,
          }
        );
      },
    },
    mock: {
      id: "mock",
      label: "Mock (offline)",
      run: async () => ({
        ...buildMockSimulation(),
        attempts: [
          {
            label: "Mock attempt A",
            hypothesis: "Baseline prototype uses standard components.",
            approach: "Assemble low-fidelity prototype and validate core mechanism.",
            viability: 58,
            blockers: ["Requires lab bench validation."],
            nextSteps: ["Build prototype", "Test critical constraints"],
          },
          {
            label: "Mock attempt B",
            hypothesis: "Alternative materials reduce cost and complexity.",
            approach: "Swap materials and re-run tolerance checks.",
            viability: 49,
            blockers: ["Material availability unknown."],
            nextSteps: ["Source materials", "Recalculate tolerances"],
          },
        ],
        success: true,
        recommendedPath: "Assemble low-fidelity prototype and validate core mechanism.",
      }),
    },
    disabled: {
      id: "disabled",
      label: "Not run",
      run: async () => ({
        summary: "The scenario check did not run.",
        findings: [],
        confidence: 0,
      }),
    },
    external: {
      id: "external",
      label: "External engine",
      run: async (_input, options) => {
        if (!config.simulationBaseUrl) {
          throw new Error("Simulation engine base URL missing.");
        }
        options?.onAttempt?.("External engine engaged. Running simulation...");
        return runExternalSimulation(
          {
            idea: parsed,
            options: {
              attempts: options?.attempts,
              previousAttempts: options?.previousAttempts,
              searchMode: options?.searchMode,
              timeBudgetMs: options?.timeBudgetMs,
              viabilityThreshold: options?.viabilityThreshold,
              guaranteeMode: options?.guaranteeMode,
              targetConfidence: options?.targetConfidence,
              profile: options?.profile,
              parameterSweepFocus,
              parameterSweepRanges,
            },
          },
          {
            baseUrl: config.simulationBaseUrl,
            apiKey: config.simulationApiKey,
            timeoutMs: config.simulationTimeoutMs,
            signal: options?.signal,
            onEvent: options?.onAttempt,
          }
        );
      },
    },
  };

  // Already cancelled: nothing is sent.
  if (options?.signal?.aborted) throw cancelled();

  const requested = (config.simulationEngine ?? "auto").toLowerCase() as SimulationEngineId;
  let selected: SimulationEngine;
  let fallbackNote = "";

  if (config.useMockAgents || requested === "mock") {
    selected = engines.mock;
  } else if (requested === "disabled") {
    selected = engines.disabled;
  } else if (requested === "external") {
    selected = engines.external;
  } else if (requested === "openai") {
    selected = engines.openai;
  } else {
    selected = llm ? engines.openai : engines.disabled;
  }

  try {
    if (selected.id === "openai" && llm) {
      const providerLabel =
        llm.provider === "codex"
          ? "ChatGPT"
          : llm.provider === "meridian"
            ? "Claude (Meridian)"
            : llm.provider === "anthropic"
              ? "Claude"
              : llm.provider === "omniroute"
                ? "Local AI"
                : "OpenAI";
      try {
        await testLLMConnection(llm.provider, {
          apiKey: llm.apiKey,
          baseUrl: llm.baseUrl,
          signal: options?.signal,
        });
        options?.onAttempt?.(`${providerLabel} connectivity check: OK.`);
      } catch (error) {
        // A cancel during the check is not an AI that "could not be reached".
        if (options?.signal?.aborted) throw isAbortError(error) ? error : cancelled();
        const message = error instanceof Error ? error.message : "Unknown error";
        fallbackNote = message;
        if (guaranteeMode) {
          options?.onAttempt?.(
            `${providerLabel} connectivity check failed: ${message}. Retrying during simulation.`
          );
        } else {
          // Never substitute sample data into a real analysis.
          options?.onAttempt?.(
            `${providerLabel} could not be reached: ${message}. Skipping the scenario check.`
          );
          selected = engines.disabled;
        }
      }
    }
    const engineOptions = {
      onAttempt: options?.onAttempt,
      attempts: options?.attempts,
      previousAttempts: options?.previousAttempts,
      searchMode: config.simulationSearchMode ?? "bounded",
      timeBudgetMs: config.simulationTimeBudgetMinutes
        ? config.simulationTimeBudgetMinutes * 60_000
        : 0,
      viabilityThreshold: config.simulationViabilityThreshold,
      guaranteeMode: config.simulationGuaranteeMode,
      targetConfidence: config.simulationViabilityThreshold,
      profile: config.simulationProfile,
      signal: options?.signal,
      allowFallbackModel: config.simulationAllowFallbackModel,
    };
    const simulation = await selected.run(parsed, engineOptions);
    return {
      message: `Simulation generated with ${selected.label}.${fallbackNote ? ` ${fallbackNote}` : ""}`,
      simulation: {
        ...simulation,
        engine: selected.id,
        engineLabel: selected.label,
      },
    };
  } catch (error) {
    if (isAbortError(error)) {
      throw error;
    }
    if (options?.signal?.aborted) {
      throw cancelled();
    }
    if (selected.id === "openai" && isNetworkError(error)) {
      const message = error instanceof Error ? error.message : "Network error";
      if (guaranteeMode) {
        options?.onAttempt?.(
          `OpenAI network error: ${message}. Time budget exhausted; retry when online.`
        );
        return {
          message: `Simulation failed (${selected.label}): ${message}`,
          simulation: {
            summary: `Simulation failed: ${message}`,
            findings: [],
            confidence: 0,
            // A check that failed to run is recorded as "not run" so it cannot
            // lower the verdict.
            engine: "disabled",
            engineLabel: "Not run",
          },
        };
      }
      // Never substitute sample data into a real analysis.
      options?.onAttempt?.(`The AI could not be reached: ${message}. Skipping the scenario check.`);
      return {
        message: `Scenario check skipped: the AI could not be reached (${message}).`,
        simulation: {
          summary: "The scenario check did not run because the AI could not be reached.",
          findings: [],
          confidence: 0,
          engine: "disabled",
          engineLabel: "Not run",
        },
      };
    }
    const message = error instanceof Error ? error.message : "Unknown error";
    if (selected.id === "openai" && message === "OpenAI key missing.") {
      const simulation = engines.disabled.run(parsed);
      return {
        message: "Simulation skipped: OpenAI key missing.",
        simulation: {
          ...(await simulation),
          summary: "Simulation skipped: OpenAI key missing.",
          engine: "disabled",
          engineLabel: "Not run",
        },
      };
    }
    if (selected.id === "openai" && /OpenAI error:\s*401|OpenAI error:\s*403/i.test(message)) {
      return {
        message: "Simulation failed (OpenAI): authentication error. Check your API key.",
        simulation: {
          summary: "Simulation failed: OpenAI authentication error. Check your API key.",
          findings: [],
          confidence: 0,
          // A check that failed to run is recorded as "not run" so it cannot
          // lower the verdict.
          engine: "disabled",
          engineLabel: "Not run",
        },
      };
    }
    if (
      selected.id === "openai" &&
      (message.includes("OpenAI response missing content") ||
        message.includes("OpenAI refused response"))
    ) {
      return {
        message: "Simulation restricted by model safety policy. High-level fallback used.",
        simulation: {
          ...buildRestrictedSimulation(),
          engine: selected.id,
          engineLabel: selected.label,
        },
      };
    }
    return {
      message: `Simulation failed (${selected.label}): ${message}`,
      simulation: {
        summary: `Simulation failed: ${message}`,
        findings: [],
        confidence: 0,
        // A check that failed to run is recorded as "not run" so it cannot
        // lower the verdict.
        engine: "disabled",
        engineLabel: "Not run",
      },
    };
  }
};
