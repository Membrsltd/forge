"use strict";

const http = require("node:http");
const crypto = require("node:crypto");

const port = Number(process.env.SIM_PORT || 8788);
const apiKey = process.env.OPENAI_API_KEY || process.env.SIM_OPENAI_API_KEY || "";
const baseUrl = (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(
  /\/$/,
  ""
);
const model = process.env.OPENAI_MODEL || "gpt-4o-mini";
const timeoutMs = Number(process.env.SIM_TIMEOUT_MS || 60000);
const maxTokens = Number(process.env.SIM_MAX_TOKENS || 700);
const retries = Number(process.env.SIM_RETRIES || 2);

const readBody = (req) =>
  new Promise((resolve) => {
    let data = "";
    req.on("data", (chunk) => {
      data += chunk;
    });
    req.on("end", () => resolve(data));
  });

const respondJson = (res, status, payload) => {
  const body = JSON.stringify(payload, null, 2);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
};

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const requestWithRetry = async (url, init) => {
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, { ...init, signal: controller.signal });
      clearTimeout(timeout);
      if (response.ok || attempt === retries) {
        return response;
      }
    } catch (error) {
      clearTimeout(timeout);
      if (attempt === retries) {
        throw error;
      }
    }
    await delay(500 + attempt * 800);
  }
  throw new Error("Request failed after retries.");
};

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

const pickProfile = (idea, requested) => {
  if (requested && requested !== "auto") {
    return requested;
  }
  const text = [
    idea.title,
    idea.summary,
    ...(idea.constraints || []),
    ...(idea.risks || []),
  ]
    .join(" ")
    .toLowerCase();
  if (/(medical|drug|therapy|disease|biotech|pharma|vaccine)/.test(text)) {
    return "biotech";
  }
  if (/(aerospace|rocket|satellite|propulsion|space|avionics)/.test(text)) {
    return "aerospace";
  }
  if (/(energy|battery|fuel|grid|thermal|solar|wind|hydrogen)/.test(text)) {
    return "energy";
  }
  if (/(software|platform|api|algorithm|ai|ml|data|cloud|saas)/.test(text)) {
    return "software";
  }
  if (/(manufactur|factory|tooling|production|assembly|cnc|molding)/.test(text)) {
    return "manufacturing";
  }
  return "hardware";
};

const focusLibrary = {
  hardware: [
    { label: "Mechanism path", focus: "Validate the core mechanism in real-world conditions." },
    { label: "Materials path", focus: "Identify viable materials and component availability." },
    { label: "Manufacturing path", focus: "Check manufacturability, assembly, tolerances." },
    { label: "Integration path", focus: "Assess power, controls, and system integration." },
    { label: "Reliability path", focus: "Stress durability, safety margins, maintenance needs." },
  ],
  biotech: [
    { label: "Compound screen", focus: "Identify viable compound classes and screening plan." },
    { label: "Delivery path", focus: "Assess delivery mechanism, dosage, targeting." },
    { label: "Safety & efficacy", focus: "Evaluate toxicity risks and trial pathways." },
    { label: "Regulatory path", focus: "Map compliance and validation checkpoints." },
    { label: "Scale-up path", focus: "Assess manufacturing scale-up and stability." },
  ],
  energy: [
    { label: "Energy balance", focus: "Validate energy balance and efficiency constraints." },
    { label: "Thermal management", focus: "Assess thermal limits and cooling requirements." },
    { label: "Storage & delivery", focus: "Check storage media and degradation risks." },
    { label: "Regulatory path", focus: "Identify compliance and certification milestones." },
    { label: "Cost & supply", focus: "Evaluate supply chain availability and costs." },
  ],
  software: [
    { label: "Algorithm path", focus: "Validate algorithmic feasibility and accuracy bounds." },
    { label: "Data path", focus: "Check data availability, privacy, and quality." },
    { label: "Infrastructure path", focus: "Assess scaling, latency, and deployment needs." },
    { label: "Security path", focus: "Evaluate security, compliance, and risk mitigations." },
    { label: "Adoption path", focus: "Assess workflow integration and adoption friction." },
  ],
  manufacturing: [
    { label: "Process path", focus: "Validate process flow, cycle time, and yield." },
    { label: "Tooling path", focus: "Assess tooling needs and setup costs." },
    { label: "Quality path", focus: "Check quality controls and standards." },
    { label: "Supply chain", focus: "Validate suppliers, lead times, logistics." },
    { label: "Cost realism", focus: "Assess BOM cost and margins." },
  ],
  aerospace: [
    { label: "Propulsion path", focus: "Validate propulsion mechanism and thrust constraints." },
    { label: "Structural path", focus: "Assess structural integrity and vibration." },
    { label: "Guidance path", focus: "Evaluate controls and avionics integration." },
    { label: "Thermal path", focus: "Check thermal loads and insulation needs." },
    { label: "Regulatory path", focus: "Map certifications and flight testing gates." },
  ],
  general: [
    { label: "Mechanism path", focus: "Validate the core mechanism in real-world conditions." },
    { label: "Materials path", focus: "Identify viable materials and component availability." },
    { label: "Manufacturing path", focus: "Check manufacturability and assembly." },
    { label: "Reliability path", focus: "Stress durability and safety margins." },
  ],
};

const buildAttemptSignature = (label, approach) => {
  const normalized = `${label}::${approach}`.toLowerCase().trim();
  return crypto.createHash("sha256").update(normalized).digest("hex");
};

const parseJsonFromResponse = (response) => {
  const first = response.indexOf("{");
  const last = response.lastIndexOf("}");
  const slice = first >= 0 && last > first ? response.slice(first, last + 1) : response;
  return JSON.parse(slice);
};

const extractFindings = (text) => {
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.filter((line) => /^(-|\*|•|\d+\.)\s+/.test(line)).slice(0, 6);
};

const buildMockSimulation = (idea) => ({
  summary: `Mock simulation completed for "${idea.summary || idea.title || "Concept"}".`,
  findings: [
    "Core mechanism appears plausible at small scale.",
    "Supply chain risks require vendor validation.",
    "Prototype validation plan recommended.",
  ],
  confidence: 55,
  success: false,
  recommendedPath: "Build a low-fidelity prototype and validate the core mechanism.",
  attempts: [],
});

const callOpenAI = async (messages) => {
  const response = await requestWithRetry(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      messages,
      max_tokens: maxTokens,
    }),
  });
  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`OpenAI error: ${response.status} ${errorText}`);
  }
  const data = await response.json();
  const content = data?.choices?.[0]?.message?.content;
  if (!content) {
    throw new Error("OpenAI response missing content");
  }
  return content.trim();
};

const runSimulation = async (idea, options) => {
  if (!apiKey) {
    return buildMockSimulation(idea);
  }

  const profile = pickProfile(idea, options.profile);
  const library = focusLibrary[profile] || focusLibrary.general;
  const attemptsWanted = options.attempts || library.length;
  const searchMode = options.searchMode || "bounded";
  const timeBudgetMs = Number(options.timeBudgetMs || 0);
  const guaranteeMode = Boolean(options.guaranteeMode);
  const targetConfidence = clamp(Number(options.targetConfidence || options.viabilityThreshold || 90), 1, 99);
  const attemptQueue = library.slice(0, attemptsWanted);
  const previousAttempts = options.previousAttempts || [];
  const previousSignatures = new Set(previousAttempts.map((item) => item.signature));
  const attempts = [];
  const trace = [];
  let best = { viability: -1, label: "", approach: "" };
  const startTime = Date.now();

  trace.push(`Simulation profile: ${profile}`);
  trace.push(`Objective: reach ${targetConfidence}% confidence if possible.`);

  let index = 0;
  while (attempts.length < (searchMode === "extended" ? 20 : attemptQueue.length)) {
    if (timeBudgetMs > 0 && Date.now() - startTime > timeBudgetMs) {
      trace.push("Time budget exhausted.");
      break;
    }

    const seed =
      index < attemptQueue.length
        ? attemptQueue[index]
        : { label: `Exploration ${index + 1}`, focus: "Propose a fresh real-world approach." };

    trace.push(`Testing ${seed.label}: ${seed.focus}`);

    const prompt = `Return JSON only with keys: label, hypothesis, approach, viability (0-100), blockers (string[]), nextSteps (string[]).
Simulate real-world feasibility with materials, manufacturing, regulatory, supply chain, cost, and validation constraints.

Focus: ${seed.focus}

Invention summary: ${idea.summary || idea.title}
Constraints: ${(idea.constraints || []).join(", ") || "none"}
Assumptions: ${(idea.assumptions || []).join(", ") || "none"}
Environment: ${(idea.environment || []).join(", ") || "none"}
Risks: ${(idea.risks || []).join(", ") || "none"}

If a best approach exists, propose a stronger challenger in real-world conditions.`;

    const response = await callOpenAI([
      { role: "system", content: "Return only JSON." },
      { role: "user", content: prompt },
    ]);

    let parsed;
    try {
      parsed = parseJsonFromResponse(response);
    } catch {
      parsed = {
        label: seed.label,
        hypothesis: "Hypothesis not provided; needs refinement.",
        approach: response,
        viability: 45,
        blockers: [],
        nextSteps: extractFindings(response),
      };
    }

    const viability = clamp(Math.round(Number(parsed.viability || 45)), 0, 100);
    const attempt = {
      label: parsed.label || seed.label,
      hypothesis: parsed.hypothesis || "",
      approach: parsed.approach || "",
      viability,
      blockers: Array.isArray(parsed.blockers) ? parsed.blockers : [],
      nextSteps: Array.isArray(parsed.nextSteps) ? parsed.nextSteps : [],
    };
    const signature = buildAttemptSignature(attempt.label, attempt.approach);
    if (previousSignatures.has(signature)) {
      trace.push(`Skipped duplicate attempt: ${attempt.label}`);
      index += 1;
      continue;
    }
    previousSignatures.add(signature);
    attempts.push(attempt);

    if (viability > best.viability) {
      best = { viability, label: attempt.label, approach: attempt.approach };
    }
    if (guaranteeMode && attempts.length >= 3 && best.viability >= targetConfidence) {
      trace.push(`Target confidence ${targetConfidence}% reached.`);
      break;
    }
    index += 1;
  }

  if (attempts.length === 0) {
    return {
      summary: "Simulation attempts were not generated.",
      findings: [],
      confidence: 0,
      success: false,
      attempts: [],
      trace,
    };
  }

  const success = best.viability >= targetConfidence;
  const findings = [
    `Top path: ${best.label}.`,
    ...attempts[0].nextSteps.slice(0, 2),
  ].filter(Boolean);

  return {
    summary: success
      ? `Target confidence ${targetConfidence}% reached. Most viable path: ${best.label}.`
      : `No approach reached ${targetConfidence}% confidence after ${attempts.length} attempts.`,
    findings,
    confidence: clamp(best.viability, 0, 100),
    success,
    recommendedPath: success ? best.approach : undefined,
    attempts,
    trace,
  };
};

const server = http.createServer(async (req, res) => {
  if (req.method === "GET" && (req.url === "/health" || req.url === "/status")) {
    return respondJson(res, 200, {
      ok: true,
      name: "FeasibilityAI Simulation Engine",
      version: "0.1.0",
      model,
      time: new Date().toISOString(),
    });
  }

  if (req.method === "POST" && req.url === "/simulate") {
    const raw = await readBody(req);
    try {
      const payload = JSON.parse(raw || "{}");
      const simulation = await runSimulation(payload.idea || {}, payload.options || {});
      return respondJson(res, 200, simulation);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Invalid payload";
      return respondJson(res, 400, { error: message });
    }
  }

  return respondJson(res, 404, { error: "Not found" });
});

server.listen(port, () => {
  // eslint-disable-next-line no-console
  console.log(`Simulation engine listening on http://127.0.0.1:${port}`);
});
