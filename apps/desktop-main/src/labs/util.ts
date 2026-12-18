// Small helpers that several modules used to define for themselves.
//
// The one shared module for numeric, text and shape helpers. Each body here is
// an earlier local copy, unchanged, so every caller behaves exactly as before:
// num, tidy, round2 and clampScore came from labs/margin, redesign, variation,
// stress-mix, build-route, constraints, explorer, pipeline.ts and
// simulation-manager.ts (clampConfidence); the JSON readers from labs/agent,
// build-route, explorer, analysis-agents.ts and simulation-manager.ts; delay
// from integrations/http.ts, simulation-manager.ts, research-browser.ts and
// research-challenge.ts; buildAttemptSignature from db.ts and
// simulation-manager.ts; inferPrimitive and parseDimensions from cad-engine.ts,
// pipeline.ts and ipc.ts; toNumber from integrations/simulationExternal.ts;
// clamp and round1 from scoring.ts; numIgnoringCommas from quant-sim.ts;
// significantWords from research.ts and research-parse.ts; makeRandom and
// seedFromId from labs/stress-mix.ts (quant-sim.ts seeded was a copy);
// clampRounded from analysis-agents.ts clampInt and ipc.ts clampNumber; num
// also from compound-check.ts (named `number` there). Callers that wrap these
// rather than copy them: cad-engine's parseCadJson and pipeline's boundScore.
// Unit tests: __tests__/util-helpers.test.ts.

import crypto from "node:crypto";
import type { ParsedIdeaInput } from "../db.js";

/** A finite number read from a lab reply or model output, or undefined. */
export const num = (value: unknown): number | undefined => {
  /*
   * null is a lab's way of saying "this was not reached" (the dynamics lab
   * returns it for an event that never happened: docs/dynamics-lab.md), and
   * Number(null) is 0, so an unreached flight time or settling time would
   * enter a report as a measured zero and hold through every condition. A
   * figure a lab declined to produce is not a figure worth 0.
   *
   * No real zero is lost by this: a grounded node really is 0 V and arrives
   * as the number 0, not as null. The copies in variation.ts, margin.ts and
   * redesign.ts disagreed about this; this is the one that is right.
   */
  if (value === null) return undefined;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
};

/** Rounds to a sane number of places so a report does not print 0.10500000000000001. */
export const tidy = (value: number): number => Number(value.toFixed(6));

/** Two decimal places, for figures quoted in prose. */
export const round2 = (n: number): number => Math.round(n * 100) / 100;

/** A 0–100 score, rounded to a whole number. */
export const clampScore = (value: number): number => Math.max(0, Math.min(100, Math.round(value)));

/**
 * A rounded number clamped to [low, high], or the fallback when the value is
 * not a finite number. From analysis-agents.ts (clampInt, fallback 0) and
 * ipc.ts (clampNumber).
 */
export const clampRounded = (value: unknown, low: number, high: number, fallback: number): number => {
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric)) {
    return fallback;
  }
  return Math.min(high, Math.max(low, Math.round(numeric)));
};

/**
 * A seed from the candidate's id.
 *
 * FNV-1a, so the same candidate always samples the same points and a reviewer
 * can rerun exactly what was reported. Deriving it from the id rather than the
 * clock is the whole point: a sample nobody can reproduce is an anecdote.
 */
export const seedFromId = (id: string): number => {
  let hash = 0x811c9dc5;
  for (let index = 0; index < id.length; index += 1) {
    hash ^= id.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
};

/** mulberry32: small, fast, and the same everywhere this runs. */
/**
 * A seeded random number generator (mulberry32), so a sample can be rerun.
 * From stress-mix.ts; quant-sim.ts had a copy (seeded), and so did the bench.
 */
export const makeRandom = (seed: number): (() => number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};


/**
 * The first `{` to the last `}` of a model reply, parsed. Throws "No JSON in
 * reply" when there is no object at all; callers report that message.
 */
export const extractJsonObject = <T>(reply: string): T => {
  const match = reply.match(/\{[\s\S]*\}/);
  if (!match) throw new Error("No JSON in reply");
  return JSON.parse(match[0]) as T;
};

/**
 * Like extractJsonObject, but with no braces it parses the whole reply, so the
 * error is JSON.parse's own. Kept separate because callers' messages differ.
 */
export const parseJsonFromResponse = <T>(response: string): T => {
  let parsedJson = response;
  const firstBrace = response.indexOf("{");
  const lastBrace = response.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
    parsedJson = response.slice(firstBrace, lastBrace + 1);
  }
  return JSON.parse(parsedJson) as T;
};

/**
 * A pause. With a signal, a cancel ends it at once and it rejects with an
 * AbortError -- simulation-manager.ts had its own copy for exactly that (its
 * pauses used to run to the end, up to 9 seconds, after a cancel), and that
 * behaviour belongs to the shared one rather than to one caller.
 */
export const delay = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const abortError = () =>
      Object.assign(new Error("The operation was cancelled."), { name: "AbortError" });
    if (signal?.aborted) return reject(abortError());
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });

/**
 * The key a simulation attempt is stored and deduplicated under. db.ts writes
 * it and simulation-manager.ts compares against it, so the two must agree:
 * one definition makes that structural rather than a matter of keeping two
 * copies in step.
 */
export const buildAttemptSignature = (label: string, approach: string) => {
  const normalized = `${label}::${approach}`.toLowerCase().trim();
  return crypto.createHash("sha256").update(normalized).digest("hex");
};

/** A chat message as both LLM clients (OpenAI-style and Anthropic) take it. */
export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

/**
 * The slice of an LLM client the labs call. Both real clients and every test
 * double satisfy it; it replaces three local `(messages: any, options?: any)`
 * copies.
 */
export type LabChatClient = {
  chat: (messages: ChatMessage[], options?: { signal?: AbortSignal; maxTokens?: number; temperature?: number }) => Promise<string>;
};

/**
 * A finite number as given, or the fallback. Unlike num, a numeric string is
 * not coerced: "72" gives the fallback.
 */
/**
 * A number from an external reply, else `fallback`.
 *
 * Text that reads as a number counts (QA-066): the simulation engine sends
 * "40" as often as 40, and refusing it scored a real reply as zero. Text that
 * does not read as a number still falls back, as does anything else.
 */
export const toNumber = (value: unknown, fallback: number) => {
  if (typeof value === "number") return Number.isFinite(value) ? value : fallback;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }
  return fallback;
};

/** Clamp to [low, high], 0–100 by default, without rounding (see clampScore). */
export const clamp = (value: number, low = 0, high = 100) => Math.min(high, Math.max(low, value));

/** One decimal place. */
export const round1 = (value: number) => Math.round(value * 10) / 10;

/**
 * The words worth matching in a query or a result: lower-cased, split on
 * anything that is not a letter or digit, and longer than three characters.
 * From research.ts (words) and research-parse.ts (queryWords).
 */
export const significantWords = (text: string) =>
  text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 3);

/**
 * A number from model output, ignoring thousands separators ("1,500" is 1500).
 * Unlike num, NaN and Infinity are passed through, and null, undefined and ""
 * are 0. From quant-sim.ts.
 */
export const numIgnoringCommas = (value: unknown) => (typeof value === "number" ? value : Number(String(value ?? "").replace(/,/g, "")));

// What shape and size a quick CAD primitive should be, read from the idea's
// own words. A missing idea gives a box of the default size.
export const inferPrimitive = (parsed: ParsedIdeaInput | null) => {
  if (!parsed) {
    return "box";
  }
  const text = [parsed.title, parsed.summary, ...(parsed.constraints ?? [])]
    .join(" ")
    .toLowerCase();
  if (/(cylinder|tube|pipe|bottle|rod|column)/.test(text)) {
    return "cylinder";
  }
  if (/(sphere|ball|dome|orb|bubble)/.test(text)) {
    return "sphere";
  }
  if (/(panel|plate|sheet|screen|slab)/.test(text)) {
    return "plate";
  }
  return "box";
};

export const parseDimensions = (parsed: ParsedIdeaInput | null) => {
  const fallback = { width: 100, height: 60, depth: 40, unit: "mm" };
  if (!parsed) {
    return fallback;
  }
  const text = [parsed.summary, ...(parsed.constraints ?? [])].join(" ");
  const regex = /(\d+(?:\.\d+)?)\s*(mm|cm|m)/gi;
  const values: number[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text))) {
    const raw = Number.parseFloat(match[1]);
    const unit = match[2].toLowerCase();
    if (Number.isNaN(raw)) {
      continue;
    }
    const scale = unit === "m" ? 1000 : unit === "cm" ? 10 : 1;
    values.push(raw * scale);
  }
  if (values.length === 0) {
    return fallback;
  }
  const clamp = (value: number) =>
    Math.max(20, Math.min(500, Math.round(value)));
  if (values.length === 1) {
    const size = clamp(values[0]);
    return { width: size, height: size, depth: size, unit: "mm" };
  }
  if (values.length === 2) {
    const width = clamp(values[0]);
    const height = clamp(values[1]);
    const depth = clamp((width + height) / 2);
    return { width, height, depth, unit: "mm" };
  }
  return {
    width: clamp(values[0]),
    height: clamp(values[1]),
    depth: clamp(values[2]),
    unit: "mm",
  };
};
