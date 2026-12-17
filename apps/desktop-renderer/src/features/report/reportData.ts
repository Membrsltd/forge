// The result as data: what the result page and the report say, in one JSON
// file a user can keep or pass to another tool. It is not the run log (that
// is "Run data (JSON)" in the workshop's run history).
import { resolveVerdict } from "../../lib/verdict";
import { isWebMode } from "../../web-helpers";
import { downloadText, savedMessage } from "../common/download";

export type ReportData = {
  idea: { name: string; summary: string };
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

export const buildReportData = (report: SavedReport, projectName: string): ReportData => {
  const p = report.payload;
  const card = p.scorecard ?? {};
  const scores: ReportData["scores"] = { overall: card.overall };
  for (const [key, name] of SCORE_NAMES) scores[name] = card[key];
  const nextSteps = p.decision?.nextSteps?.length ? p.decision.nextSteps : p.prototypePlan ?? [];
  return {
    idea: { name: projectName, summary: p.summary ?? "" },
    verdict: {
      label: resolveVerdict(p.decision?.verdict, card.overall).label,
      confidence: percent(p.decision?.confidence),
      rationale: p.decision?.rationale,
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

/** Saves the result as data and returns the message saying where it went. */
export const exportReportData = (report: SavedReport, projectName: string): string => {
  const data = buildReportData(report, projectName);
  const filename = reportDataFileName(projectName, data.generatedAt);
  downloadText(filename, JSON.stringify(data, null, 2), "application/json");
  return savedMessage(filename, isWebMode());
};
