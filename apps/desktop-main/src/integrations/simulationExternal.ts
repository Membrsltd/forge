import crypto from "node:crypto";
import { readErrorBody, readJson, redactSecrets, requestWithRetry } from "./http.js";
import type { ParsedIdeaInput, SimulationSummary } from "../db.js";

export type ExternalSimulationConfig = {
  baseUrl: string;
  apiKey?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  onEvent?: (message: string) => void;
};

type ExternalSimulationRequest = {
  idea: ParsedIdeaInput;
  options?: {
    attempts?: number;
    previousAttempts?: { signature: string; label: string; approach: string }[];
    searchMode?: "bounded" | "extended";
    timeBudgetMs?: number;
    viabilityThreshold?: number;
    guaranteeMode?: boolean;
    targetConfidence?: number;
    profile?: string;
    parameterSweepFocus?: string;
    parameterSweepRanges?: string[];
    streamId?: string;
  };
};

const normalizeBaseUrl = (value: string) => (value.endsWith("/") ? value.slice(0, -1) : value);

// Engines that write their numbers as text ("40") are read too (QA-066); text
// that is not a number still falls back.
const toNumber = (value: unknown, fallback: number) => {
  if (typeof value === "number") return Number.isFinite(value) ? value : fallback;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }
  return fallback;
};

const parseAttempts = (value: unknown) => {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .map((item) => {
      if (!item || typeof item !== "object") {
        return null;
      }
      const raw = item as Record<string, unknown>;
      const label = typeof raw.label === "string" ? raw.label : "Attempt";
      const hypothesis = typeof raw.hypothesis === "string" ? raw.hypothesis : "";
      const approach = typeof raw.approach === "string" ? raw.approach : "";
      const viability = toNumber(raw.viability, 0);
      const blockers = Array.isArray(raw.blockers)
        ? raw.blockers.filter((entry): entry is string => typeof entry === "string")
        : [];
      const nextSteps = Array.isArray(raw.nextSteps)
        ? raw.nextSteps.filter((entry): entry is string => typeof entry === "string")
        : [];
      return { label, hypothesis, approach, viability, blockers, nextSteps };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);
};

const toWsUrl = (baseUrl: string, streamId: string, apiKey?: string) => {
  const url = new URL(baseUrl);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.pathname = `${url.pathname.replace(/\/$/, "")}/stream`;
  url.searchParams.set("streamId", streamId);
  if (apiKey) {
    url.searchParams.set("apiKey", apiKey);
  }
  return url.toString();
};

type ProgressSocket = {
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: (() => void) | null;
  close: () => void;
};

/**
 * Closes the progress connection. Its handlers are taken off first: a socket
 * closed while still connecting reports an error afterwards, which is not a
 * stream failure once the run is over.
 */
const closeStream = (ws: ProgressSocket) => {
  ws.onmessage = null;
  ws.onerror = null;
  try {
    ws.close();
  } catch {
    // Ignore close errors.
  }
};

const openStream = (
  baseUrl: string,
  streamId: string,
  apiKey: string | undefined,
  onEvent?: (message: string) => void,
  signal?: AbortSignal
) => {
  if (!onEvent) {
    return null;
  }
  const WebSocketImpl = (globalThis as unknown as {
    WebSocket?: new (url: string) => {
      onmessage: ((event: { data: unknown }) => void) | null;
      onerror: (() => void) | null;
      close: () => void;
    };
  }).WebSocket;
  if (!WebSocketImpl) {
    onEvent("Streaming unavailable in this runtime.");
    return null;
  }
  const wsUrl = toWsUrl(baseUrl, streamId, apiKey);
  const ws = new WebSocketImpl(wsUrl);
  ws.onmessage = (event) => {
    const data = typeof event.data === "string" ? event.data : "";
    if (data) {
      // The engine's own words go to the job log: it may echo its address,
      // which carries the key.
      onEvent(redactSecrets(data, [apiKey]));
    }
  };
  ws.onerror = () => {
    onEvent("External stream error.");
  };
  if (signal) {
    signal.addEventListener(
      "abort",
      () => closeStream(ws),
      { once: true }
    );
  }
  return ws;
};

export const runExternalSimulation = async (
  payload: ExternalSimulationRequest,
  config: ExternalSimulationConfig
): Promise<SimulationSummary> => {
  const baseUrl = normalizeBaseUrl(config.baseUrl);
  const url = `${baseUrl}/simulate`;
  const streamId = config.onEvent ? crypto.randomUUID() : undefined;
  const ws = streamId
    ? openStream(baseUrl, streamId, config.apiKey, config.onEvent, config.signal)
    : null;
  const streamPayload = streamId
    ? {
        ...payload,
        options: {
          ...(payload.options ?? {}),
          streamId,
        },
      }
    : payload;
  // The progress connection's address carries the key: it is closed however
  // the run ends. It was closed only after a success, so every failed run
  // (an error status, a reply that was not JSON, a timeout, a network failure)
  // left it open.
  try {
    const response = await requestWithRetry(
      url,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
        },
        body: JSON.stringify(streamPayload),
      },
      {
        timeoutMs: config.timeoutMs ?? 90000,
        retries: 2,
        signal: config.signal,
      }
    );

    if (!response.ok) {
      const errorText = await readErrorBody(response, [config.apiKey]);
      throw new Error(`External simulation error: ${response.status} ${errorText}`);
    }

    const data = await readJson<Record<string, unknown> | null>(response, "External simulation");
    const raw = data && typeof data === "object" && "simulation" in data
      ? (data.simulation as Record<string, unknown>)
      : (data as Record<string, unknown>);
    const summary = typeof raw?.summary === "string" ? raw.summary : "External simulation response received.";
    const findings = Array.isArray(raw?.findings)
      ? raw.findings.filter((item): item is string => typeof item === "string")
      : [];
    const confidence = Math.max(0, Math.min(100, Math.round(toNumber(raw?.confidence, 0))));
    const success = typeof raw?.success === "boolean" ? raw.success : undefined;
    const recommendedPath =
      typeof raw?.recommendedPath === "string" ? raw.recommendedPath : undefined;
    const attempts = parseAttempts(raw?.attempts);

    return {
      summary,
      findings,
      confidence,
      success,
      recommendedPath,
      attempts,
    };
  } finally {
    if (ws) closeStream(ws);
  }
};

export const checkExternalSimulation = async (
  config: ExternalSimulationConfig
): Promise<{ ok: boolean; status?: number; message?: string }> => {
  const baseUrl = normalizeBaseUrl(config.baseUrl);
  const endpoints = ["/health", "/status"];
  let lastMessage = "";
  for (const endpoint of endpoints) {
    const response = await requestWithRetry(
      `${baseUrl}${endpoint}`,
      {
        method: "GET",
        headers: {
          ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
        },
      },
      {
        timeoutMs: config.timeoutMs ?? 8000,
        retries: 0,
        signal: config.signal,
      }
    );
    const body = await readErrorBody(response, [config.apiKey]);
    if (response.ok) {
      return {
        ok: true,
        status: response.status,
        message: body || "External engine healthy.",
      };
    }
    lastMessage = `Status ${response.status}: ${body}`;
  }
  return { ok: false, message: lastMessage || "External engine unavailable." };
};
