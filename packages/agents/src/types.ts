export type PipelineStage =
  | "parse"
  | "evidence"
  | "technical"
  | "novelty"
  | "scoring"
  | "prototype"
  | "cad"
  | "simulation";

export type PipelineStatus = "queued" | "running" | "completed" | "failed" | "cancelled";

export interface AgentContext {
  projectId: string;
  ideaId?: string;
  nowIso: string;
}

export interface AgentInput {
  projectId: string;
  data: unknown;
}

export interface AgentOutput {
  projectId: string;
  data: unknown;
}

export interface AgentResult {
  stage: PipelineStage;
  status: PipelineStatus;
  output?: AgentOutput;
  error?: string;
  startedAt: string;
  endedAt: string;
}

export interface Agent {
  stage: PipelineStage;
  run: (input: AgentInput, context: AgentContext) => Promise<AgentOutput>;
}

export interface PipelineRunOptions {
  onStatus?: (result: AgentResult) => void;
  isCancelled?: () => boolean;
}
