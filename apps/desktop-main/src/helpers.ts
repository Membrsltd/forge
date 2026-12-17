// Small helpers that several modules used to define for themselves.
//
// Each was copied verbatim into two or three files (labs/margin, redesign,
// variation, stress-mix, build-route, constraints, explorer, agent;
// pipeline.ts, analysis-agents.ts, simulation-manager.ts, db.ts,
// integrations/http.ts, research-browser.ts). The bodies here are those
// copies, unchanged, so every caller behaves exactly as before.

import crypto from "node:crypto";

/** A finite number read from a lab reply or model output, or undefined. */
export const num = (value: unknown): number | undefined => {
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

export const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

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
