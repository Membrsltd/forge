// The result as data: what the result page and the report say, in one JSON
// file a user can keep or pass to another tool. It is not the run log (that
// is "Run data (JSON)" in the workshop's run history).
import { resolveVerdict } from "../../lib/verdict";
import { isWebMode } from "../../web-helpers";
import { downloadText, savedMessage } from "../common/download";

export type ReportData = {
  /** The idea brief as the user saved it. */
  idea: {
    name: string;
    description: string;
    targetUsers: string[];
    whereUsed: string[];
    limits: string[];
    openQuestions: string[];
  };
  verdict: { label: string; confidence?: number; rationale?: string; note?: string };
  scores: { overall?: number } & Record<string, number | undefined>;
  risks: string[];
  assumptions: string[];
  nextSteps: string[];
  sources: { title: string; url?: string; snippet?: string }[];
  generatedAt: string;
  sample: boolean;
};

/** The parts of a saved report this reads; both report shapes have them. */
type SavedReport = {
  projectId?: string;
  createdAt?: string;
  payload: {
    generatedAt?: string;
    summary?: string;
    analysisMode?: string;
    decision?: { verdict?: string; confidence?: number; rationale?: string; note?: string; nextSteps?: string[] };
    scorecard?: Partial<Record<"overall" | "technicalPlausibility" | "noveltyRisk" | "complexity" | "costRealism" | "assumptionImpact", number>>;
    risks?: string[];
    assumptions?: string[];
    prototypePlan?: string[];
    evidence?: { highlights?: { title: string; url?: string; snippet?: string }[] };
  };
};

// The same plain names the result page uses for each score.
const SCORE_NAMES = [
  ["technicalPlausibility", "buildable"],
  ["noveltyRisk", "original"],
  ["complexity", "simpleToBuild"],
  ["costRealism", "costRealistic"],
  ["assumptionImpact", "resilient"],
] as const;

const percent = (value: number | undefined) =>
  typeof value === "number" && Number.isFinite(value) ? Math.round(value <= 1 ? value * 100 : value) : undefined;

/** The idea brief as saved by the idea brief page (getDraft). */
export type SavedDraft = {
  description: string;
  targetUsers: string;
  environment: string;
  constraints: string;
  assumptions: string;
};

/** One item per line, as the brief's fields are written. */
const lines = (value: string | undefined) =>
  (value ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

export const buildReportData = (report: SavedReport, projectName: string, brief?: SavedDraft | null): ReportData => {
  const p = report.payload;
  const card = p.scorecard ?? {};
  const scores: ReportData["scores"] = { overall: card.overall };
  for (const [key, name] of SCORE_NAMES) scores[name] = card[key];
  const nextSteps = p.decision?.nextSteps?.length ? p.decision.nextSteps : p.prototypePlan ?? [];
  return {
    // The brief comes from what the user saved. The report's own summary is
    // the reasoning behind the verdict, which is verdict.rationale.
    idea: {
      name: projectName,
      description: brief?.description.trim() ?? "",
      targetUsers: lines(brief?.targetUsers),
      whereUsed: lines(brief?.environment),
      limits: lines(brief?.constraints),
      openQuestions: lines(brief?.assumptions),
    },
    verdict: {
      label: resolveVerdict(p.decision?.verdict, card.overall).label,
      confidence: percent(p.decision?.confidence),
      rationale: p.decision?.rationale ?? p.summary,
      note: p.decision?.note,
    },
    scores,
    risks: p.risks ?? [],
    assumptions: p.assumptions ?? [],
    nextSteps,
    sources: (p.evidence?.highlights ?? []).map(({ title, url, snippet }) => ({ title, url, snippet })),
    generatedAt: p.generatedAt ?? report.createdAt ?? "",
    sample: p.analysisMode === "demo",
  };
};

/** "Solar vaccine cooler", 2026-12-10 → "solar-vaccine-cooler-2026-12-10.json". */
export const reportDataFileName = (projectName: string, generatedAt: string): string => {
  const slug =
    projectName
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "forge-result";
  const date = /^\d{4}-\d{2}-\d{2}/.test(generatedAt) ? generatedAt.slice(0, 10) : "";
  return `${date ? `${slug}-${date}` : slug}.json`;
};

/** The saved brief: the draft the user wrote, or else the idea as Forge understood it. */
const loadBrief = async (projectId: string | undefined): Promise<SavedDraft | null> => {
  const api = typeof window === "undefined" ? undefined : window.forge;
  if (!projectId || !api) return null;
  const draft = await api.getDraft?.(projectId).catch(() => null);
  if (draft && draft.description.trim()) return draft;
  const parsed = await api.getParsedIdea?.(projectId).catch(() => null);
  if (!parsed) return null;
  return {
    description: parsed.summary ?? "",
    targetUsers: (parsed.targetUsers ?? []).join("\n"),
    environment: (parsed.environment ?? []).join("\n"),
    constraints: (parsed.constraints ?? []).join("\n"),
    assumptions: (parsed.assumptions ?? []).join("\n"),
  };
};

/** Saves the result and its brief as data, and returns the message saying where it went. */
export const exportReportData = async (report: SavedReport, projectName: string): Promise<string> => {
  const data = buildReportData(report, projectName, await loadBrief(report.projectId));
  const filename = reportDataFileName(projectName, data.generatedAt);
  downloadText(filename, JSON.stringify(data, null, 2), "application/json");
  return savedMessage(filename, isWebMode());
};
