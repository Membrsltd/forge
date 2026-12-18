import React from "react";
import { Details } from "../../common/Details";
import type { ApiConfig, SimulationProvider } from "../ProjectDetails";

export type SettingsPanelProps = {
  config: ApiConfig;
  configError: string | null;
  configLoading: boolean;
  configSaved: string | null;
  configSaving: boolean;
  externalCheckLoading: boolean;
  externalCheckStatus: string | null;
  handleCheckExternalSimulation: () => Promise<void>;
  handleCheckTrellis: () => Promise<void>;
  handleCheckTrellisAuth: () => Promise<void>;
  handleDeleteProvider: (id: string) => Promise<void>;
  handleSaveConfig: () => Promise<void>;
  handleSaveProvider: () => Promise<void>;
  modelCatalog: string[];
  modelsError: string | null;
  modelsLoading: boolean;
  providerError: string | null;
  providerForm: { id: string; name: string; baseUrl: string; apiKey: string; };
  providerSaving: boolean;
  refreshModelCatalog: () => Promise<void>;
  setProviderForm: React.Dispatch<React.SetStateAction<{ id: string; name: string; baseUrl: string; apiKey: string; }>>;
  simulationProviders: SimulationProvider[];
  trellisAuthLoading: boolean;
  trellisAuthStatus: string | null;
  trellisCheckLoading: boolean;
  trellisCheckStatus: string | null;
  updateConfigField: (field: keyof ApiConfig, value: string | number | boolean) => void;
};

/**
 * Advanced settings: which AI services, simulator and 3D tools to use.
 * Moved out of ProjectDetails as it was: the page owns the state and passes
 * it in, so this only renders.
 */
export const SettingsPanel = ({
  config, configError, configLoading, configSaved, configSaving, externalCheckLoading,
  externalCheckStatus, handleCheckExternalSimulation, handleCheckTrellis, handleCheckTrellisAuth,
  handleDeleteProvider, handleSaveConfig, handleSaveProvider, modelCatalog, modelsError,
  modelsLoading, providerError, providerForm, providerSaving, refreshModelCatalog, setProviderForm,
  simulationProviders, trellisAuthLoading, trellisAuthStatus, trellisCheckLoading,
  trellisCheckStatus, updateConfigField,
}: SettingsPanelProps) => (
    <div className="details__panel details__panel--secondary" id="section-config">
      <div>
        <h2>Advanced AI settings</h2>
        <p>
          Most people only need <strong>Settings</strong> in the sidebar to connect an AI.
          Use these controls only when you need a direct API, local proxy, image model or simulator.
        </p>
      </div>
      <Details className="details__fold" label="AI services and models" hint={"AI, simulation and 3D model settings"}>
        {configLoading ? (
          <p className="details__muted">Loading settings...</p>
        ) : (
          <div className="details__config">
            <label>
              <span className="details__label">LLM provider</span>
              <select
                value={config.llmProvider}
                onChange={(event) =>
                  updateConfigField(
                    "llmProvider",
                    event.target.value as ApiConfig["llmProvider"]
                  )
                }
              >
                <option value="codex">Codex OAuth (recommended for analysis)</option>
                <option value="meridian">Meridian local proxy</option>
                <option value="anthropic">Anthropic API key</option>
                <option value="openai">OpenAI API key</option>
              </select>
            </label>
            <label>
              <span className="details__label">Meridian base URL</span>
              <input
                type="text"
                value={config.meridianBaseUrl}
                placeholder="http://127.0.0.1:3456"
                onChange={(event) => updateConfigField("meridianBaseUrl", event.target.value)}
              />
            </label>
            <label>
              <span className="details__label">Meridian model</span>
              <select
                value={config.meridianModel || "claude-opus-4-7"}
                onChange={(event) => updateConfigField("meridianModel", event.target.value)}
              >
                <option value="claude-opus-4-7">claude-opus-4-7 (latest)</option>
                <option value="claude-opus-4-6">claude-opus-4-6</option>
                <option value="claude-sonnet-4-6">claude-sonnet-4-6 (balanced)</option>
                <option value="claude-haiku-4-5">claude-haiku-4-5 (fast)</option>
              </select>
            </label>
            <label>
              <span className="details__label">Anthropic API key</span>
              <input
                type="password"
                value={config.anthropicApiKey}
                placeholder="sk-ant-..."
                onChange={(event) => updateConfigField("anthropicApiKey", event.target.value)}
              />
            </label>
            <label>
              <span className="details__label">Anthropic model</span>
              <select
                value={config.anthropicModel || "claude-opus-4-7"}
                onChange={(event) => updateConfigField("anthropicModel", event.target.value)}
              >
                <option value="claude-opus-4-7">claude-opus-4-7 (most capable)</option>
                <option value="claude-sonnet-4-6">claude-sonnet-4-6 (balanced)</option>
                <option value="claude-haiku-4-5-20251001">claude-haiku-4-5 (fast)</option>
              </select>
            </label>
            <label>
              <span className="details__label">OpenAI API key (optional / image fallback)</span>
              <input
                type="password"
                value={config.openaiApiKey}
                onChange={(event) => updateConfigField("openaiApiKey", event.target.value)}
              />
            </label>
            <label>
              <span className="details__label">OpenAI model</span>
              <div className="details__model-row">
                <select
                  value={modelCatalog.includes(config.openaiModel) ? config.openaiModel : "custom"}
                  onChange={(event) => {
                    const value = event.target.value;
                    if (value !== "custom") {
                      updateConfigField("openaiModel", value);
                    }
                  }}
                >
                  {(modelCatalog.length ? modelCatalog : [
                    "gpt-4o-mini",
                    "gpt-4o",
                    "gpt-4.1-mini",
                    "gpt-4.1",
                  ]).map((model) => (
                    <option key={model} value={model}>
                      {model}
                    </option>
                  ))}
                  <option value="custom">Custom…</option>
                </select>
                <button
                  type="button"
                  className="ghost"
                  onClick={refreshModelCatalog}
                  disabled={modelsLoading}
                >
                  {modelsLoading ? "Loading..." : "Refresh models"}
                </button>
              </div>
              <input
                type="text"
                value={config.openaiModel}
                placeholder="Type a model name"
                onChange={(event) => updateConfigField("openaiModel", event.target.value)}
              />
              {modelsError && <span className="details__error">{modelsError}</span>}
            </label>
            <label>
              <span className="details__label">Image generation provider</span>
              <select
                value={config.imageProvider}
                onChange={(event) =>
                  updateConfigField(
                    "imageProvider",
                    event.target.value as ApiConfig["imageProvider"]
                  )
                }
              >
                <option value="openai">OpenAI (paid)</option>
                <option value="local-sd-webui">Local GPU (Stable Diffusion WebUI)</option>
                <option value="grok">Grok Imagine (xAI)</option>
                <option value="mock">Mock (placeholder)</option>
              </select>
              <span className="details__muted">
                Local GPU uses Automatic1111/Forge with the API enabled. Grok uses your Grok sign-in or xAI key
                from Settings → AI.
              </span>
            </label>
            <label className="details__toggle">
              <span className="details__label">Force IPv4 (network stability)</span>
              <span className="details__toggle-row">
                <input
                  type="checkbox"
                  checked={config.forceIpv4}
                  onChange={(event) =>
                    updateConfigField("forceIpv4", event.target.checked)
                  }
                />
                <span>Use IPv4‑first DNS to reduce OpenAI fetch failures.</span>
              </span>
            </label>
            {config.imageProvider === "local-sd-webui" && (
              <label>
                <span className="details__label">Local image base URL</span>
                <input
                  type="text"
                  value={config.imageBaseUrl}
                  placeholder="http://127.0.0.1:7860"
                  onChange={(event) =>
                    updateConfigField("imageBaseUrl", event.target.value)
                  }
                />
              </label>
            )}
            <label>
              <span className="details__label">OpenAI image model</span>
              <div className="details__model-row">
                {(() => {
                  const imageModels = (modelCatalog.length
                    ? modelCatalog.filter((model) => /image|dall-e/i.test(model))
                    : ["gpt-image-1"]) as string[];
                  const selectValue = config.useCheapestImageModel
                    ? "auto"
                    : imageModels.includes(config.openaiImageModel)
                      ? config.openaiImageModel
                      : "custom";
                  return (
                    <select
                      value={selectValue}
                      disabled={config.imageProvider !== "openai"}
                      onChange={(event) => {
                        const value = event.target.value;
                        if (value === "auto") {
                          updateConfigField("useCheapestImageModel", true);
                        } else if (value === "custom") {
                          updateConfigField("useCheapestImageModel", false);
                        } else {
                          updateConfigField("useCheapestImageModel", false);
                          updateConfigField("openaiImageModel", value);
                        }
                      }}
                    >
                      <option value="auto">Cheapest (auto)</option>
                      {imageModels.map((model) => (
                        <option key={model} value={model}>
                          {model}
                        </option>
                      ))}
                      <option value="custom">Custom…</option>
                    </select>
                  );
                })()}
              </div>
              <input
                type="text"
                value={config.openaiImageModel}
                placeholder="Type an image model name"
                disabled={config.useCheapestImageModel || config.imageProvider !== "openai"}
                onChange={(event) =>
                  updateConfigField("openaiImageModel", event.target.value)
                }
              />
              <label className="details__toggle">
                <span className="details__label">Use cheapest image model</span>
                <span className="details__toggle-row">
                  <input
                    type="checkbox"
                    checked={config.useCheapestImageModel}
                    disabled={config.imageProvider !== "openai"}
                    onChange={(event) =>
                      updateConfigField("useCheapestImageModel", event.target.checked)
                    }
                  />
                  <span>Let Forge pick the lowest-cost image model.</span>
                </span>
              </label>
            </label>
            <label>
              <span className="details__label">Simulation engine</span>
              <select
                value={config.simulationEngine}
                onChange={(event) =>
                  updateConfigField(
                    "simulationEngine",
                    event.target.value as ApiConfig["simulationEngine"]
                  )
                }
              >
                <option value="auto">Auto</option>
                <option value="openai">OpenAI (AI)</option>
                <option value="external">External engine (HTTP)</option>
                <option value="mock">Mock (offline)</option>
                <option value="disabled">Disabled</option>
              </select>
            </label>
            <label>
              <span className="details__label">Simulation model override</span>
              <input
                type="text"
                value={config.simulationModel}
                placeholder="Leave blank to use the main model"
                disabled={
                  config.simulationEngine === "external" ||
                  config.simulationEngine === "mock" ||
                  config.simulationEngine === "disabled"
                }
                onChange={(event) =>
                  updateConfigField("simulationModel", event.target.value)
                }
              />
              <span className="details__muted">
                Use this to pick a model that works well for simulation output.
              </span>
            </label>
            {config.simulationEngine === "external" && (
              <>
                <label>
                  <span className="details__label">External simulator</span>
                  <select
                    value={config.simulationExternalProviderId}
                    onChange={(event) =>
                      updateConfigField("simulationExternalProviderId", event.target.value)
                    }
                  >
                    <option value="">Manual endpoint</option>
                    {simulationProviders.map((provider) => (
                      <option key={provider.id} value={provider.id}>
                        {provider.name}
                      </option>
                    ))}
                  </select>
                  <span className="details__muted">
                    Choose a registered simulator or leave on manual endpoint.
                  </span>
                </label>
                <label>
                  <span className="details__label">Simulation engine base URL</span>
                  <input
                    type="text"
                    value={config.simulationBaseUrl}
                    placeholder="https://sim.example.com"
                    disabled={Boolean(config.simulationExternalProviderId)}
                    onChange={(event) =>
                      updateConfigField("simulationBaseUrl", event.target.value)
                    }
                  />
                  <span className="details__muted">
                    Expected endpoint: POST /simulate returning summary, findings, confidence.
                  </span>
                </label>
                <label>
                  <span className="details__label">Simulation engine API key</span>
                  <input
                    type="password"
                    value={config.simulationApiKey}
                    disabled={Boolean(config.simulationExternalProviderId)}
                    onChange={(event) =>
                      updateConfigField("simulationApiKey", event.target.value)
                    }
                  />
                </label>
                <div className="details__row">
                  <button
                    type="button"
                    className="ghost"
                    onClick={handleCheckExternalSimulation}
                    disabled={
                      externalCheckLoading ||
                      (!config.simulationExternalProviderId && !config.simulationBaseUrl.trim())
                    }
                  >
                    {externalCheckLoading ? "Checking..." : "Check external engine"}
                  </button>
                  {externalCheckStatus && (
                    <span className="details__muted">{externalCheckStatus}</span>
                  )}
                </div>
                <div className="details__provider">
                  <span className="details__label">Register simulator</span>
                  <div className="details__row">
                    <input
                      type="text"
                      placeholder="Provider name"
                      value={providerForm.name}
                      onChange={(event) =>
                        setProviderForm((current) => ({
                          ...current,
                          name: event.target.value,
                        }))
                      }
                    />
                    <input
                      type="text"
                      placeholder="https://sim.example.com"
                      value={providerForm.baseUrl}
                      onChange={(event) =>
                        setProviderForm((current) => ({
                          ...current,
                          baseUrl: event.target.value,
                        }))
                      }
                    />
                  </div>
                  <div className="details__row">
                    <input
                      type="password"
                      placeholder="API key (optional)"
                      value={providerForm.apiKey}
                      onChange={(event) =>
                        setProviderForm((current) => ({
                          ...current,
                          apiKey: event.target.value,
                        }))
                      }
                    />
                    <button
                      type="button"
                      className="ghost"
                      onClick={handleSaveProvider}
                      disabled={providerSaving}
                    >
                      {providerSaving ? "Saving..." : "Save provider"}
                    </button>
                  </div>
                  {providerError ? (
                    <div className="details__error">{providerError}</div>
                  ) : null}
                  {simulationProviders.length > 0 ? (
                    <div className="details__provider-list">
                      {simulationProviders.map((provider) => (
                        <div key={provider.id} className="details__provider-card">
                          <div>
                            <strong>{provider.name}</strong>
                            <div className="details__muted">{provider.baseUrl}</div>
                          </div>
                          <button
                            type="button"
                            className="ghost"
                            onClick={() => handleDeleteProvider(provider.id)}
                          >
                            Remove
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="details__muted">No external simulators registered.</p>
                  )}
                </div>
              </>
            )}
            <label>
              <span className="details__label">Simulation search mode</span>
              <select
                value={config.simulationSearchMode}
                onChange={(event) =>
                  updateConfigField(
                    "simulationSearchMode",
                    event.target.value as ApiConfig["simulationSearchMode"]
                  )
                }
              >
                <option value="bounded">Standard (3 attempts)</option>
                <option value="extended">Extended (time-boxed)</option>
              </select>
            </label>
            <label>
              <span className="details__label">Simulation library</span>
              <select
                value={config.simulationProfile}
                onChange={(event) =>
                  updateConfigField(
                    "simulationProfile",
                    event.target.value as ApiConfig["simulationProfile"]
                  )
                }
              >
                <option value="auto">Auto-detect</option>
                <option value="hardware">Hardware</option>
                <option value="biotech">Biotech/medical</option>
                <option value="energy">Energy systems</option>
                <option value="software">Software/AI</option>
                <option value="manufacturing">Manufacturing</option>
                <option value="aerospace">Aerospace</option>
                <option value="general">General research</option>
              </select>
              <span className="details__muted">
                Select a domain library to bias simulation attempts.
              </span>
            </label>
            <label>
              <span className="details__label">Parameter sweep focus</span>
              <input
                type="text"
                value={config.simulationParameterFocus}
                placeholder="e.g., thermal limits, payload mass, duty cycle"
                onChange={(event) =>
                  updateConfigField("simulationParameterFocus", event.target.value)
                }
              />
              <span className="details__muted">
                Provide the main variable theme to prioritize during the sweep.
              </span>
            </label>
            <label>
              <span className="details__label">Parameter sweep ranges</span>
              <textarea
                value={config.simulationParameterRanges}
                placeholder={"Example:\nThrust-to-weight: 3–6\nPower budget: 20–50 kW\nMass: 200–500 kg"}
                rows={4}
                onChange={(event) =>
                  updateConfigField("simulationParameterRanges", event.target.value)
                }
              />
              <span className="details__muted">
                One per line. Use "Name: range" to define explicit bounds.
              </span>
            </label>
            <label className="details__toggle">
              <span className="details__label">Guarantee mode</span>
              <span className="details__toggle-row">
                <input
                  type="checkbox"
                  checked={config.simulationGuaranteeMode}
                  onChange={(event) =>
                    updateConfigField("simulationGuaranteeMode", event.target.checked)
                  }
                />
                <span>
                  Keep searching until target confidence is reached or time runs out.
                </span>
              </span>
            </label>
            <label className="details__toggle">
              <span className="details__label">Allow fallback model on refusal</span>
              <span className="details__toggle-row">
                <input
                  type="checkbox"
                  checked={config.simulationAllowFallbackModel}
                  disabled={
                    config.simulationEngine === "external" ||
                    config.simulationEngine === "mock" ||
                    config.simulationEngine === "disabled"
                  }
                  onChange={(event) =>
                    updateConfigField("simulationAllowFallbackModel", event.target.checked)
                  }
                />
                <span>
                  If the primary model refuses, try a safer fallback model once.
                </span>
              </span>
            </label>
            <label>
              <span className="details__label">Target confidence</span>
              <select
                value={config.simulationViabilityThreshold}
                onChange={(event) =>
                  updateConfigField(
                    "simulationViabilityThreshold",
                    Number(event.target.value)
                  )
                }
              >
                <option value={80}>80%</option>
                <option value={85}>85%</option>
                <option value={90}>90%</option>
                <option value={95}>95%</option>
                <option value={97}>97%</option>
              </select>
              <span className="details__muted">
                Guarantees are capped by real-world uncertainty and time budget.
              </span>
            </label>
            <label>
              <span className="details__label">Simulation time budget</span>
              <select
                value={config.simulationTimeBudgetMinutes}
                onChange={(event) =>
                  updateConfigField(
                    "simulationTimeBudgetMinutes",
                    Number(event.target.value)
                  )
                }
              >
                <option value={5}>5 minutes</option>
                <option value={10}>10 minutes</option>
                <option value={20}>20 minutes</option>
                <option value={30}>30 minutes</option>
                <option value={45}>45 minutes</option>
                <option value={60}>60 minutes</option>
              </select>
              <span className="details__muted">
                Extended mode keeps testing new approaches until viable or time runs out.
              </span>
            </label>
            <label>
              <span className="details__label">Simulation request timeout</span>
              <select
                value={config.simulationTimeoutMs}
                onChange={(event) =>
                  updateConfigField(
                    "simulationTimeoutMs",
                    Number(event.target.value)
                  )
                }
              >
                <option value={30000}>30 seconds</option>
                <option value={45000}>45 seconds</option>
                <option value={60000}>60 seconds</option>
                <option value={90000}>90 seconds</option>
                <option value={120000}>120 seconds</option>
                <option value={180000}>180 seconds</option>
              </select>
              <span className="details__muted">
                Increase if the simulation stage reports timeouts.
              </span>
            </label>
            <label>
              <span className="details__label">Patent API key</span>
              <input
                type="password"
                value={config.patentApiKey}
                onChange={(event) => updateConfigField("patentApiKey", event.target.value)}
              />
            </label>
            <label>
              <span className="details__label">Patent API base URL</span>
              <input
                type="text"
                value={config.patentBaseUrl}
                placeholder="https://api.example.com"
                onChange={(event) => updateConfigField("patentBaseUrl", event.target.value)}
              />
            </label>
            <label>
              <span className="details__label">CAD engine</span>
              <select
                value={config.cadProvider}
                onChange={(event) =>
                  updateConfigField("cadProvider", event.target.value as ApiConfig["cadProvider"])
                }
              >
                <option value="primitive">Primitive (offline)</option>
                <option value="text-to-cad">Text-to-CAD (AI)</option>
                <option value="trellis-2">Trellis 2 (Image-to-3D)</option>
                <option value="disabled">Disabled</option>
              </select>
            </label>
            {config.cadProvider === "trellis-2" && (
              <>
                <label>
                  <span className="details__label">Trellis base URL</span>
                  <input
                    type="text"
                    value={config.trellisBaseUrl}
                    placeholder="http://127.0.0.1:7861"
                    onChange={(event) =>
                      updateConfigField("trellisBaseUrl", event.target.value)
                    }
                  />
                </label>
                <label>
                  <span className="details__label">Trellis API key (optional)</span>
                  <input
                    type="password"
                    value={config.trellisApiKey}
                    onChange={(event) =>
                      updateConfigField("trellisApiKey", event.target.value)
                    }
                  />
                </label>
                <label>
                  <span className="details__label">Hugging Face token (for gated weights)</span>
                  <input
                    type="password"
                    value={config.trellisHfToken}
                    placeholder="hf_..."
                    onChange={(event) =>
                      updateConfigField("trellisHfToken", event.target.value)
                    }
                  />
                </label>
                <label>
                  <span className="details__label">Trellis model</span>
                  <input
                    type="text"
                    value={config.trellisModel}
                    placeholder="microsoft/TRELLIS.2-4B"
                    onChange={(event) =>
                      updateConfigField("trellisModel", event.target.value)
                    }
                  />
                </label>
                <label>
                  <span className="details__label">Trellis mode</span>
                  <select
                    value={config.trellisMode}
                    onChange={(event) =>
                      updateConfigField("trellisMode", event.target.value as ApiConfig["trellisMode"])
                    }
                  >
                    <option value="auto">Auto</option>
                    <option value="gpu">GPU</option>
                    <option value="cpu">CPU</option>
                  </select>
                </label>
                <div className="details__row">
                  <button
                    type="button"
                    className="ghost"
                    onClick={handleCheckTrellis}
                    disabled={trellisCheckLoading || !config.trellisBaseUrl.trim()}
                  >
                    {trellisCheckLoading ? "Checking..." : "Check Trellis"}
                  </button>
                  {trellisCheckStatus && (
                    <span className="details__muted">{trellisCheckStatus}</span>
                  )}
                </div>
                <div className="details__row">
                  <button
                    type="button"
                    className="ghost"
                    onClick={handleCheckTrellisAuth}
                    disabled={trellisAuthLoading || !config.trellisHfToken.trim()}
                  >
                    {trellisAuthLoading ? "Validating..." : "Test HF token"}
                  </button>
                  {trellisAuthStatus && (
                    <span className="details__muted">{trellisAuthStatus}</span>
                  )}
                </div>
              </>
            )}
            <label className="details__toggle">
              <span className="details__label">Offline mock mode</span>
              <span className="details__toggle-row">
                <input
                  type="checkbox"
                  checked={config.useMockAgents}
                  onChange={(event) =>
                    updateConfigField("useMockAgents", event.target.checked)
                  }
                />
                <span>Use mock agents to run analysis without API keys.</span>
              </span>
            </label>
            <label className="details__toggle">
              <span className="details__label">Auto-export report bundle</span>
              <span className="details__toggle-row">
                <input
                  type="checkbox"
                  checked={config.autoExportOnComplete}
                  onChange={(event) =>
                    updateConfigField("autoExportOnComplete", event.target.checked)
                  }
                />
                <span>Export PDF + JSON + media when analysis completes.</span>
              </span>
            </label>
            <label>
              <span className="details__label">Auto-export format</span>
              <select
                value={config.autoExportFormat}
                onChange={(event) =>
                  updateConfigField(
                    "autoExportFormat",
                    event.target.value as ApiConfig["autoExportFormat"]
                  )
                }
                disabled={!config.autoExportOnComplete}
              >
                <option value="zip">Zip archive</option>
                <option value="folder">Folder</option>
              </select>
            </label>
            <label className="details__toggle">
              <span className="details__label">Skip PDF when headless</span>
              <span className="details__toggle-row">
                <input
                  type="checkbox"
                  checked={config.autoExportSkipPdfWhenHeadless}
                  disabled={!config.autoExportOnComplete}
                  onChange={(event) =>
                    updateConfigField("autoExportSkipPdfWhenHeadless", event.target.checked)
                  }
                />
                <span>Silent mode: export JSON + media only in headless runs.</span>
              </span>
            </label>
            <div className="details__config-actions">
              <button
                type="button"
                className="primary"
                onClick={handleSaveConfig}
                disabled={configSaving}
              >
                {configSaving ? "Saving..." : "Save settings"}
              </button>
              {configSaved && <span className="details__success">{configSaved}</span>}
            </div>
            {configError && <div className="details__error">{configError}</div>}
          </div>
        )}
      </Details>
    </div>
);
