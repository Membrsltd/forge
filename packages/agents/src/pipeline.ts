import {
  Agent,
  AgentContext,
  AgentInput,
  AgentResult,
  PipelineRunOptions,
  PipelineStage,
} from "./types";

export class PipelineRunner {
  private readonly agents: Map<PipelineStage, Agent>;

  constructor(agents: Agent[]) {
    this.agents = new Map(agents.map((agent) => [agent.stage, agent]));
  }

  async run(
    stages: PipelineStage[],
    initialInput: AgentInput,
    context: AgentContext,
    options: PipelineRunOptions = {}
  ): Promise<AgentResult[]> {
    const results: AgentResult[] = [];
    let currentInput = initialInput;

    for (const stage of stages) {
      if (options.isCancelled?.()) {
        results.push(this.cancelResult(stage, context));
        break;
      }

      const agent = this.agents.get(stage);
      if (!agent) {
        const missing = this.failResult(stage, context, "Agent not registered");
        results.push(missing);
        options.onStatus?.(missing);
        break;
      }

      const startedAt = new Date().toISOString();
      options.onStatus?.({
        stage,
        status: "running",
        startedAt,
        endedAt: startedAt,
      });

      try {
        const output = await agent.run(currentInput, context);
        const endedAt = new Date().toISOString();
        const result: AgentResult = {
          stage,
          status: "completed",
          output,
          startedAt,
          endedAt,
        };
        results.push(result);
        options.onStatus?.(result);
        currentInput = { projectId: output.projectId, data: output.data };
      } catch (error) {
        const endedAt = new Date().toISOString();
        const result: AgentResult = {
          stage,
          status: "failed",
          error: error instanceof Error ? error.message : "Unknown error",
          startedAt,
          endedAt,
        };
        results.push(result);
        options.onStatus?.(result);
        break;
      }
    }

    return results;
  }

  private cancelResult(stage: PipelineStage, context: AgentContext): AgentResult {
    const now = new Date().toISOString();
    return {
      stage,
      status: "cancelled",
      startedAt: context.nowIso ?? now,
      endedAt: now,
    };
  }

  private failResult(stage: PipelineStage, context: AgentContext, error: string): AgentResult {
    const now = new Date().toISOString();
    return {
      stage,
      status: "failed",
      error,
      startedAt: context.nowIso ?? now,
      endedAt: now,
    };
  }
}
