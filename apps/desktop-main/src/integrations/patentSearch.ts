import crypto from "node:crypto";
import { readErrorBody, readJson, requestWithRetry } from "./http.js";

export type PatentSearchConfig = {
  apiKey: string;
  baseUrl: string;
  /** Settings' research mode: "off" means no online lookup, patent search included. */
  researchMode?: string;
};

export type PatentSearchResult = {
  id: string;
  title: string;
  snippet: string;
  url?: string;
  score: number;
};

export const createPatentSearchClient = (config: PatentSearchConfig) => {
  const resolveEndpoint = () => {
    const trimmed = config.baseUrl.trim();
    if (!trimmed) {
      return "";
    }
    if (/\/search\/?$/.test(trimmed)) {
      return trimmed;
    }
    return `${trimmed.replace(/\/$/, "")}/search`;
  };

  const pickValue = (obj: Record<string, unknown>, keys: string[]) => {
    for (const key of keys) {
      const value = obj[key];
      if (typeof value === "string" && value.trim()) {
        return value;
      }
    }
    return "";
  };

  const pickValueDeep = (candidates: Array<Record<string, unknown> | undefined>, keys: string[]) => {
    for (const candidate of candidates) {
      if (!candidate) {
        continue;
      }
      const value = pickValue(candidate, keys);
      if (value) {
        return value;
      }
    }
    return "";
  };

  const pickNumber = (obj: Record<string, unknown>, keys: string[]) => {
    for (const key of keys) {
      const value = obj[key];
      if (typeof value === "number" && !Number.isNaN(value)) {
        return value;
      }
      if (typeof value === "string") {
        const parsed = Number(value);
        if (!Number.isNaN(parsed)) {
          return parsed;
        }
      }
    }
    return 0;
  };

  const pickNumberDeep = (candidates: Array<Record<string, unknown> | undefined>, keys: string[]) => {
    for (const candidate of candidates) {
      if (!candidate) {
        continue;
      }
      const value = pickNumber(candidate, keys);
      if (value) {
        return value;
      }
    }
    return 0;
  };

  const search = async (
    query: string,
    options?: { signal?: AbortSignal }
  ): Promise<PatentSearchResult[]> => {
    // Research off means no online lookup, and a patent search is one.
    if (config.researchMode === "off") return [];
    const endpoint = resolveEndpoint();
    if (!endpoint) {
      throw new Error("Patent API base URL missing.");
    }
    if (!config.apiKey?.trim()) {
      throw new Error("Patent search needs an API key. Add one in Settings.");
    }
    const response = await requestWithRetry(
      endpoint,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ query, q: query, text: query }),
      },
      { timeoutMs: 20000, retries: 2, signal: options?.signal }
    );

    if (!response.ok) {
      const errorText = await readErrorBody(response, [config.apiKey]);
      throw new Error(`Patent search error: ${response.status} ${errorText}`);
    }

    const data = (await readJson(response, "Patent search")) as
      | {
          results?: unknown[];
          data?: unknown[];
          hits?: unknown[];
          patents?: unknown[];
          items?: unknown[];
          documents?: unknown[];
        }
      | unknown[];

    const results = Array.isArray(data)
      ? data
      : Array.isArray((data as { results?: unknown[] }).results)
        ? (data as { results: unknown[] }).results
        : Array.isArray((data as { data?: unknown[] }).data)
          ? (data as { data: unknown[] }).data
          : Array.isArray((data as { hits?: unknown[] }).hits)
            ? (data as { hits: unknown[] }).hits
            : Array.isArray((data as { patents?: unknown[] }).patents)
              ? (data as { patents: unknown[] }).patents
              : Array.isArray((data as { items?: unknown[] }).items)
                ? (data as { items: unknown[] }).items
                : Array.isArray((data as { documents?: unknown[] }).documents)
                  ? (data as { documents: unknown[] }).documents
                  : [];

    return results
      .map((raw) => {
        if (!raw || typeof raw !== "object") {
          return null;
        }
        const item = raw as Record<string, unknown>;
        const nested = [
          item,
          (item.patent as Record<string, unknown> | undefined),
          (item.document as Record<string, unknown> | undefined),
          (item.meta as Record<string, unknown> | undefined),
          (item.payload as Record<string, unknown> | undefined),
        ];
        const id =
          pickValueDeep(nested, ["id", "patent_id", "publication_number", "doc_id"]) ||
          crypto.randomUUID();
        const title =
          pickValueDeep(nested, ["title", "patent_title", "name", "headline"]) ||
          "Untitled patent";
        const snippet =
          pickValueDeep(nested, ["snippet", "abstract", "summary", "description", "claim"]) ||
          pickValueDeep(nested, ["title", "patent_title", "name", "headline"]);
        const url = pickValueDeep(nested, [
          "url",
          "link",
          "patent_url",
          "document_url",
          "publication_url",
        ]);
        const score = pickNumberDeep(nested, ["score", "relevance", "similarity", "rank"]);
        const result: PatentSearchResult = url
          ? { id, title, snippet, url, score }
          : { id, title, snippet, score };
        return result;
      })
      .filter((item): item is PatentSearchResult => Boolean(item));
  };

  return { search };
};
