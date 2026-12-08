import { Agent, AgentContext, AgentInput, AgentOutput } from "./types";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const createMockAgent = (stage: Agent["stage"], payload: unknown): Agent => ({
  stage,
  run: async (input: AgentInput, context: AgentContext): Promise<AgentOutput> => {
    await sleep(200);
    return {
      projectId: input.projectId,
      data: {
        stage,
        payload,
        previous: input.data,
        timestamp: context.nowIso,
      },
    };
  },
});

export const mockAgents: Agent[] = [
  createMockAgent("parse", { summary: "Mock parsed idea" }),
  createMockAgent("evidence", { hits: 3 }),
  createMockAgent("technical", { notes: "Mock technical review" }),
  createMockAgent("novelty", { risk: "medium" }),
  createMockAgent("scoring", { composite: 62 }),
  createMockAgent("prototype", { steps: 4 }),
  createMockAgent("cad", { model: "primitive" }),
  createMockAgent("simulation", { status: "deferred" }),
];
