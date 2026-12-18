import React from "react";

// The provider labels the page works out, in plain words for the tile.
const PLAIN_PROVIDER: Record<string, string> = {
  "OpenAI API": "OpenAI",
  "Anthropic API": "Anthropic",
  Codex: "ChatGPT",
  Meridian: "Meridian",
};

type AiStatusTileProps = {
  config: { useMockAgents?: boolean };
  configLoading: boolean;
  aiReady: boolean;
  aiProviderLabel: string;
  onView: () => void;
};

/**
 * The workshop's AI settings tile. It says which AI is connected in plain
 * words; the technical wording it used before stays in a tooltip.
 */
export const AiStatusTile = ({ config, configLoading, aiReady, aiProviderLabel, onView }: AiStatusTileProps) => {
  const [line, title] = config.useMockAgents
    ? ["Demo mode (sample results)", "Offline mock agents enabled"]
    : aiReady
      ? [`${PLAIN_PROVIDER[aiProviderLabel] ?? aiProviderLabel} connected`, `${aiProviderLabel} ready`]
      : [configLoading ? "Loading settings" : "Open Settings to connect an AI", undefined];
  return (
    <div className={`details__snapshot ${aiReady ? "is-ready" : "is-alert"}`}>
      <span>AI settings</span>
      <strong>{configLoading ? "..." : config.useMockAgents ? "Demo" : aiReady ? "Linked" : "Offline"}</strong>
      <em title={title}>{line}</em>
      <div className="details__snapshot-actions">
        <button type="button" className="ghost" onClick={onView}>
          View
        </button>
      </div>
    </div>
  );
};
