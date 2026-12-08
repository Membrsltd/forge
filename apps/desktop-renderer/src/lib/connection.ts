// Works out, in plain words, which AI the app will use for the next analysis.

export type ConnectionState = {
  kind: "ready" | "demo" | "none" | "checking";
  /** Short label for the sidebar chip. */
  label: string;
  /** One sentence explaining what will happen on the next analysis. */
  detail: string;
  provider?: string;
};

type ConfigLike = {
  llmProvider?: string;
  useMockAgents?: boolean;
  openaiApiKey?: string;
  anthropicApiKey?: string;
};

export const CHECKING: ConnectionState = {
  kind: "checking",
  label: "Checking…",
  detail: "Checking the AI connection.",
};

export const loadConnection = async (): Promise<ConnectionState> => {
  const api = window.feasibility as
    | (NonNullable<typeof window.feasibility> & { getConfig?: () => Promise<ConfigLike> })
    | undefined;
  if (!api?.getConfig) {
    return { kind: "none", label: "Not connected", detail: "Settings are unavailable in this build." };
  }
  const config = ((await api.getConfig()) ?? {}) as ConfigLike;

  if (config.useMockAgents) {
    return {
      kind: "demo",
      label: "Demo mode",
      detail: "Analyses use built-in sample results, so nothing is sent anywhere. Connect an AI for real answers.",
    };
  }

  switch (config.llmProvider) {
    case "codex": {
      try {
        const status = await api.getCodexStatus?.();
        if (status?.authenticated) {
          return {
            kind: "ready",
            label: "ChatGPT connected",
            detail: `Analyses run through your ChatGPT sign-in${status.accountLabel ? ` (${status.accountLabel})` : ""}.`,
            provider: "codex",
          };
        }
      } catch {
        // Fall through to "not connected".
      }
      return {
        kind: "none",
        label: "Sign-in needed",
        detail: "ChatGPT sign-in is selected but not connected yet.",
        provider: "codex",
      };
    }
    case "openai":
      return config.openaiApiKey
        ? { kind: "ready", label: "OpenAI connected", detail: "Analyses use your OpenAI API key.", provider: "openai" }
        : { kind: "none", label: "API key needed", detail: "OpenAI is selected but no API key is saved.", provider: "openai" };
    case "anthropic":
      return config.anthropicApiKey
        ? { kind: "ready", label: "Claude connected", detail: "Analyses use your Anthropic API key.", provider: "anthropic" }
        : { kind: "none", label: "API key needed", detail: "Anthropic is selected but no API key is saved.", provider: "anthropic" };
    case "meridian":
      return {
        kind: "ready",
        label: "Claude sign-in",
        detail: "Analyses use your Claude plan through Claude Code on this computer.",
        provider: "meridian",
      };
    case "omniroute":
      return {
        kind: "ready",
        label: "Local AI",
        detail: "Analyses use the local AI gateway on this computer. Make sure it is running.",
        provider: config.llmProvider,
      };
    default:
      return {
        kind: "none",
        label: "No AI connected",
        detail: "Connect an AI account to analyse your own ideas, or explore with demo mode.",
      };
  }
};
