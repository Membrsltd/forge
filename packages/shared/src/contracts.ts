export type ProjectId = string;

export interface Project {
  id: ProjectId;
  name: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectSummary extends Project {
  draftUpdatedAt: string | null;
  lastRunAt: string | null;
}

export interface IdeaDraftInput {
  title: string;
  summary: string;
  description: string;
  constraints: string;
  assumptions: string;
  targetUsers: string;
  environment: string;
}

export interface IdeaDraft {
  id: string;
  projectId: ProjectId;
  title: string;
  summary: string;
  description: string;
  constraints: string;
  assumptions: string;
  targetUsers: string;
  environment: string;
  updatedAt: string;
}

export interface ParsedIdea {
  projectId: ProjectId;
  title: string;
  summary: string;
  constraints: string[];
  assumptions: string[];
  targetUsers: string[];
  environment: string[];
  risks: string[];
  updatedAt: string;
}

export interface ParsedIdea {
  projectId: ProjectId;
  summary: string;
  constraints: string[];
  assumptions: string[];
  risks: string[];
  updatedAt: string;
}

export interface EvidenceEntry {
  id: string;
  projectId: ProjectId;
  source: "patent" | "paper" | "web";
  title: string;
  snippet: string;
  url?: string;
  relevanceScore: number;
  createdAt: string;
}

export interface ScoreBreakdown {
  projectId: ProjectId;
  technicalPlausibility: number;
  noveltyRisk: number;
  complexity: number;
  costRealism: number;
  assumptionImpact: number;
  composite: number;
  rationale: string;
  createdAt: string;
}
