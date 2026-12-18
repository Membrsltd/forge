import React, { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { Icon } from "../common/Icon";
import type { ConnectionState } from "../../lib/connection";
import { ThemePreference, getThemePreference, setThemePreference, subscribeTheme } from "../../lib/theme";
import { weightsOutcome } from "./weights-outcome";

export type SettingsSection = "ai" | "privacy" | "appearance";

type SettingsProps = {
  section: SettingsSection;
  onSectionChange: (section: SettingsSection) => void;
  connection: ConnectionState;
  onConnectionChanged: () => Promise<void>;
  onTryDemo: () => Promise<void>;
  onGuidedSetup?: () => void;
  onBack?: () => void;
  backLabel?: string;
};

type CodexStatus = {
  installed?: boolean;
  authenticated?: boolean;
  accountLabel?: string | null;
  planType?: string | null;
  message?: string | null;
};

type Provider = "codex" | "meridian" | "openai" | "anthropic" | "omniroute" | "demo";

type ConfigShape = Record<string, unknown> & {
  llmProvider?: string;
  useMockAgents?: boolean;
  openaiApiKey?: string;
  anthropicApiKey?: string;
  omnirouteBaseUrl?: string;
  omnirouteModel?: string;
};

const api = () => window.forge as any;

type GrokStatus = {
  auth: "cli" | "api-key";
  cliFound: boolean;
  cliWhere?: "windows" | "wsl" | "system";
  cliVersion?: string;
  signedInAs?: string;
  apiKeySaved: boolean;
  ready: boolean;
  problem?: string;
};

const SECTIONS: { id: SettingsSection; label: string; icon: string }[] = [
  { id: "ai", label: "AI connection", icon: "cpu" },
  { id: "privacy", label: "Privacy & data", icon: "lock" },
  { id: "appearance", label: "Appearance", icon: "spark" },
];

const THEME_OPTIONS: { value: ThemePreference; label: string; hint: string }[] = [
  { value: "system", label: "System", hint: "Match this computer’s light or dark setting." },
  { value: "light", label: "Light", hint: "Light background with dark text." },
  { value: "dark", label: "Dark", hint: "Dark background with light text." },
];

// Specific, fixable wording for the mistakes people actually make with keys.
const keyProblem = (provider: "openai" | "anthropic", value: string) => {
  const key = value.trim();
  if (!key) return "Paste your API key first.";
  if (/\s/.test(key)) return "This key has a space or line break in it. Copy it again in one piece.";
  if (provider === "openai" && !key.startsWith("sk-")) {
    return "OpenAI keys start with “sk-”. Check you copied the whole key from platform.openai.com.";
  }
  if (provider === "anthropic" && !key.startsWith("sk-ant-")) {
    return "Anthropic keys start with “sk-ant-”. Check you copied the whole key from console.anthropic.com.";
  }
  if (key.length < 30) return "This key looks too short. Check it was copied in full.";
  return null;
};

const formatBytes = (bytes: number) => {
  if (!bytes) return "0 MB";
  if (bytes < 1024 * 1024 * 1024) return `${Math.round(bytes / 1024 / 1024)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`;
};

/**
 * Managed GPU runtime. Forge installs its own Python + PyTorch so nobody has to
 * run pip by hand — the GPU is detected and the matching wheel is fetched
 * automatically, the way a game finds your graphics card.
 */
const GpuRuntimeCard = () => {
  const [info, setInfo] = React.useState<null | { report?: any; state?: any; diskBytes?: number; error?: string }>(null);
  const [progress, setProgress] = React.useState<null | { phase: string; message: string; percent?: number; detail?: string }>(null);
  const [installing, setInstalling] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [withRfd, setWithRfd] = React.useState(false);

  const [weights, setWeights] = React.useState<null | { present?: boolean; bytes?: number; path?: string; error?: string }>(null);

  const refresh = React.useCallback(async () => {
    try {
      const api = (window as any).forge;
      const result = await api?.detectGpu?.();
      setInfo(result ?? { error: "This build cannot detect a GPU." });
      // Weights only exist once a runtime does, so this is cheap to skip.
      if (result?.state) {
        try {
          setWeights(await api?.gpuWeightsStatus?.());
        } catch {
          setWeights(null);
        }
      } else {
        setWeights(null);
      }
    } catch (e: any) {
      setInfo({ error: e?.message || String(e) });
    }
  }, []);

  React.useEffect(() => {
    void refresh();
    const api = (window as any).forge;
    // Progress arrives on a main-process channel; unsubscribe on unmount so a
    // finished install does not keep writing into a dead component.
    return api?.onGpuProgress?.((payload: any) => {
      setProgress(payload);
      if (payload?.phase === "done" || payload?.phase === "error") void refresh();
    });
  }, [refresh]);

  const install = async () => {
    setInstalling(true);
    setError(null);
    setProgress({ phase: "detect", message: "Starting…" });
    try {
      const api = (window as any).forge;
      const packs = withRfd ? ["boltz2", "rfdiffusion"] : ["boltz2"];
      const result = await api?.installGpuRuntime?.({ packs });
      if (result && result.ok === false) setError(result.message || "The install did not finish.");
      await refresh();
    } catch (e: any) {
      setError(e?.message || String(e));
    } finally {
      setInstalling(false);
    }
  };

  const remove = async () => {
    setInstalling(true);
    try {
      await (window as any).forge?.removeGpuRuntime?.();
      setProgress(null);
      await refresh();
    } catch (e: any) {
      setError(e?.message || String(e));
    } finally {
      setInstalling(false);
    }
  };

  const fetchWeights = async () => {
    setInstalling(true);
    setError(null);
    setNotice(null);
    setProgress({ phase: "models", message: "Starting the download…" });
    try {
      const result = await (window as any).forge?.downloadGpuWeights?.();
      const shown = weightsOutcome(result);
      setError(shown.error);
      setNotice(shown.notice);
      await refresh();
    } catch (e: any) {
      setError(e?.message || String(e));
    } finally {
      setInstalling(false);
    }
  };

  const report = info?.report;
  const state = info?.state;
  const backend = report?.backend as string | undefined;
  const gpuName = report?.primary?.name as string | undefined;
  const vramGb = report?.primary?.vram_mb ? Math.round(report.primary.vram_mb / 1024) : 0;

  return (
    <div className="card prose research">
      <p>
        The deep-learning labs (Boltz-2 for binding affinity, RFdiffusion for designing new molecules) need a GPU and
        a PyTorch environment. Forge sets that up for you: it checks what graphics card you have, downloads the
        matching build, and keeps it in its own folder. You never run an install command, and nothing touches the rest
        of your computer.
      </p>

      {info?.error && <p className="tests__fine" style={{ color: "var(--color-bad)" }}>{info.error}</p>}

      {report && (
        <ul className="overlap-list" style={{ marginTop: 10 }}>
          <li>
            <span className={`badge badge--${backend === "cpu" ? "overlap-high" : "go"}`}>
              {backend === "cpu" ? "No GPU found" : `${backend?.toUpperCase()} ready`}
            </span>
            <strong>{gpuName || "Graphics card"}</strong>
            <p>{report.advice}</p>
          </li>
          <li>
            <span className={`badge badge--${state ? "go" : "overlap-high"}`}>
              {state ? "Installed" : "Not installed"}
            </span>
            <strong>Forge's own PyTorch environment</strong>
            <p>
              {state ? (
                <>
                  {state.packages?.join(", ")} · {backend?.toUpperCase()} build · {formatBytes(info?.diskBytes ?? 0)} on
                  disk · installed {new Date(state.installedAt).toLocaleDateString()}
                </>
              ) : (
                <>
                  About {backend === "cpu" ? "400 MB" : "3 GB"} to download, using roughly{" "}
                  {backend === "cpu" ? "700 MB" : "6 GB"} of disk once unpacked. Model weights come later, only when
                  you first run one of these labs.
                </>
              )}
            </p>
          </li>
          {state && (
            <li>
              <span className={`badge badge--${weights?.present ? "go" : "overlap-high"}`}>
                {weights?.present ? "Downloaded" : "Not downloaded"}
              </span>
              <strong>Boltz-2 model weights</strong>
              <p>
                {weights?.present ? (
                  <>{formatBytes(weights.bytes ?? 0)} in {weights.path}</>
                ) : (
                  <>
                    About 8 GB, and it needs roughly 12 GB free to download and unpack safely. Forge can fetch them
                    now, or, with online research on and the MSA server allowed, leave it and the first
                    binding-affinity run will do it — which makes that one analysis take much longer with no
                    explanation on screen. Both send a protein sequence to the public MSA server, so with online
                    research off the weights are not downloaded at all.
                  </>
                )}
              </p>
            </li>
          )}
        </ul>
      )}

      {report && !state && backend !== "cpu" && (
        <label className="consent" style={{ marginTop: 6 }}>
          <input type="checkbox" checked={withRfd} onChange={(event) => setWithRfd(event.target.checked)} disabled={installing} />
          <span>
            <strong>Also try RFdiffusion (designs brand-new molecules).</strong> Much heavier, and it wants{" "}
            {report?.can_run_rfdiffusion ? "the 10 GB of VRAM you have" : "10 GB of VRAM — more than this card has"}.
            It is research software that is not packaged for easy install, so this often fails; if it does, everything
            else still works and you can set it up by hand later.
          </span>
        </label>
      )}

      {progress && installing && (
        <div style={{ marginTop: 12 }}>
          <p className="tests__fine" style={{ marginBottom: 6 }}>
            <strong>{progress.message}</strong>
            {progress.detail ? <> — {progress.detail}</> : null}
          </p>
          <div style={{ height: 6, background: "var(--color-surface-2, #2222)", borderRadius: 999, overflow: "hidden" }}>
            <div
              style={{
                height: "100%",
                width: `${progress.percent ?? 0}%`,
                background: "var(--color-accent, #6ea8fe)",
                transition: "width 400ms ease",
              }}
            />
          </div>
        </div>
      )}

      {notice && <p className="tests__fine" role="status" style={{ marginTop: 8 }}>{notice}</p>}
      {error && <p className="tests__fine" style={{ color: "var(--color-bad)", marginTop: 8 }}>{error}</p>}

      <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
        {!state && (
          <button type="button" className="btn btn--secondary" onClick={() => void install()} disabled={installing || !report}>
            {installing ? "Setting up…" : backend === "cpu" ? "Set up anyway (CPU, slow)" : "Set up GPU acceleration"}
          </button>
        )}
        {installing && (
          <button type="button" className="btn btn--ghost" onClick={() => void (window as any).forge?.cancelGpuInstall?.()}>
            Cancel
          </button>
        )}
        {state && !installing && !weights?.present && (
          <button type="button" className="btn btn--secondary" onClick={() => void fetchWeights()}>
            Download model weights (~8 GB)
          </button>
        )}
        {state && !installing && (
          <>
            <button type="button" className="btn btn--secondary" onClick={() => void install()}>
              Reinstall or add packs
            </button>
            <button type="button" className="btn btn--ghost" onClick={() => void remove()}>
              Remove ({formatBytes(info?.diskBytes ?? 0)})
            </button>
          </>
        )}
      </div>
    </div>
  );
};

const LabPacksCard = () => {
  const [state, setState] = React.useState<null | { capabilities: any; targets: any[] }>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    const run = async () => {
      setBusy(true);
      try {
        const api = (window as any).forge;
        const result = await api?.probeLabs?.();
        if (!result) throw new Error("This build cannot probe the lab packs.");
        setState(result);
      } catch (e: any) {
        setError(e?.message || String(e));
      } finally {
        setBusy(false);
      }
    };
    void run();
  }, []);
  const caps = state?.capabilities;
  const copyCmd = "pip install --user rdkit vina openbabel-wheel meeko gemmi";
  return (
    <div className="card prose research">
      <p>
        When an idea names a real chemical compound and condition, Forge can go beyond AI opinion and run actual
        tools: look up measured bioactivity on ChEMBL, real clinical trials from ClinicalTrials.gov, the known
        target proteins for the condition from Open Targets, and (with the lab packs installed) compute the molecule's
        drug-likeness with RDKit and dock it against a bundled protein target with AutoDock Vina. The three online
        lookups work out of the box; the heavier tools need a one-time install.
      </p>
      {busy && <p className="tests__fine">Checking what is installed…</p>}
      {error && <p className="tests__fine" style={{ color: "var(--color-bad)" }}>{error}</p>}
      {caps && (
        <>
          <ul className="overlap-list" style={{ marginTop: 10 }}>
            <li>
              <span className={`badge badge--${caps.canCheminfo ? "go" : "overlap-high"}`}>
                {caps.canCheminfo ? `RDKit ${caps.rdkit}` : "RDKit not installed"}
              </span>
              <strong>Cheminformatics</strong>
              <p>Drug-likeness (QED), Lipinski, Veber, PAINS/BRENK alerts, blood–brain barrier estimate.</p>
            </li>
            <li>
              <span className={`badge badge--${caps.canDock ? "go" : "overlap-high"}`}>
                {caps.canDock ? `AutoDock Vina ${caps.vina}` : "AutoDock Vina not installed"}
              </span>
              <strong>Molecular docking</strong>
              <p>Actual binding energy against bundled receptor targets (COX-2, SARS-CoV-2 Mpro, acetylcholinesterase, EGFR, MAO-B), with a reference ligand as baseline.</p>
            </li>
            <li>
              <span className={`badge badge--${caps.canCircuit ? "go" : "overlap-high"}`}>
                {caps.canCircuit ? `NumPy ${caps.numpy}` : "NumPy not installed"}
              </span>
              <strong>Circuit simulation (DC, Modified Nodal Analysis)</strong>
              <p>The AI writes a small SPICE-style netlist; the app actually solves it and reports node voltages, currents and power.</p>
            </li>
            <li>
              <span className={`badge badge--${caps.canPhysics ? "go" : "overlap-high"}`}>
                {caps.canPhysics ? `SymPy ${caps.sympy}` : "SymPy not installed"}
              </span>
              <strong>Physics / units (SymPy + scipy.constants)</strong>
              <p>Verifies the AI's physical claims by substituting units and constants into the formula and reducing to SI. Catches dimensional mistakes.</p>
            </li>
            <li>
              <span className="badge badge--go">Always on</span>
              <strong>Online biomedical databases</strong>
              <p>ChEMBL (measured bioactivity), ClinicalTrials.gov (trial registry), Open Targets (disease to target). Only short named terms are sent.</p>
            </li>
          </ul>
          {!caps.canDock && (
            <div className="tests__model" style={{ marginTop: 14 }}>
              <p className="tests__fine" style={{ marginBottom: 6 }}>
                Install the lab packs once in a terminal (all free, open-source):
              </p>
              <pre className="tests__formulas" style={{ overflowX: "auto", margin: 0 }}>
                <code>{copyCmd}</code>
              </pre>
              <p className="tests__fine">Then restart Forge. If your Python is not on the default path, put its full path in the box below.</p>
            </div>
          )}
          {state && state.targets && state.targets.length > 0 && (
            <>
              <h3 className="review__sub">Bundled receptor targets</h3>
              <ul className="overlap-list">
                {state.targets.map((target: any) => (
                  <li key={target.key}>
                    <span className="badge badge--go">PDB {target.pdb ?? "?"}</span>
                    <strong>{target.label}</strong>
                    <p>{target.description}</p>
                  </li>
                ))}
              </ul>
            </>
          )}
          <PythonPathEditor />
        </>
      )}
    </div>
  );
};

const PythonPathEditor = () => {
  const [value, setValue] = React.useState("");
  const [saved, setSaved] = React.useState(false);
  React.useEffect(() => {
    (async () => {
      const api = (window as any).forge;
      const config = await api?.getConfig?.();
      if (config?.pythonPath) setValue(config.pythonPath);
    })();
  }, []);
  const save = async () => {
    const api = (window as any).forge;
    // Saving replaces the whole configuration, so send the rest of it back
    // too; sending the path alone would drop every other setting.
    const current = (await api?.getConfig?.()) ?? {};
    await api?.saveConfig?.({ ...current, pythonPath: value.trim() || undefined });
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };
  return (
    <div className="tests__model" style={{ marginTop: 14 }}>
      <label style={{ display: "block", fontSize: "0.875rem", marginBottom: 4 }}>
        <strong>Python interpreter path (optional)</strong>
      </label>
      <div style={{ display: "flex", gap: 8 }}>
        <input
          type="text"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="/home/you/miniconda3/bin/python3"
          style={{ flex: 1, padding: "6px 10px", borderRadius: 6, border: "1px solid var(--color-stroke)" }}
        />
        <button type="button" className="btn btn--secondary" onClick={() => void save()}>
          {saved ? "Saved" : "Save"}
        </button>
      </div>
      <p className="tests__fine">Leave blank to use python3 on the system path. A restart may be needed for a change to take effect.</p>
    </div>
  );
};

export const Settings = ({
  section,
  onSectionChange,
  connection,
  onConnectionChanged,
  onTryDemo,
  onGuidedSetup,
  onBack,
  backLabel = "All ideas",
}: SettingsProps) => {
  const [config, setConfig] = useState<ConfigShape>({});
  const [searchKey, setSearchKey] = useState("");
  const [researchBrowser, setResearchBrowser] = useState<string | null>(null);
  useEffect(() => {
    if (section !== "ai") return;
    void (api() as any)
      ?.getResearchBrowser?.()
      .then((kind: string | null) => setResearchBrowser(kind ?? null))
      .catch(() => setResearchBrowser(null));
  }, [section, config.researchMode]);
  const researchMode =
    config.researchMode === "off" || config.researchMode === "basic" || config.researchMode === "web"
      ? config.researchMode
      : "browser";
  const explorerDepth =
    config.explorerDepth === "standard" || config.explorerDepth === "deep" ? config.explorerDepth : "fast";
  const [trial, setTrial] = useState<{
    sources: string[];
    problems: string[];
    pagesRead?: number;
    browser?: string | null;
    hits: { title: string; url?: string; snippet: string }[];
  } | null>(null);
  const [codex, setCodex] = useState<CodexStatus | null>(null);
  const [codexChecking, setCodexChecking] = useState(false);
  const [loginPending, setLoginPending] = useState(false);
  const [openForm, setOpenForm] = useState<Provider | null>(null);
  const [keyValue, setKeyValue] = useState("");
  const [localUrl, setLocalUrl] = useState("");
  const [localModel, setLocalModel] = useState("");
  /**
   * Models the local server reports it has.
   *
   * The model used to be free text with "for example llama3.1 or qwen2.5" as
   * the only guidance, so connecting a local model meant knowing its exact tag.
   * "llama3.2" instead of "llama3.2:3b" saves without complaint and then fails
   * mid-analysis as a model-not-found. The server can be asked, so it is.
   */
  const [localModels, setLocalModels] = useState<string[] | null>(null);
  const [localProbe, setLocalProbe] = useState<"idle" | "checking" | "failed">("idle");
  const [grok, setGrok] = useState<GrokStatus | null>(null);
  const [grokChecking, setGrokChecking] = useState(false);
  const [grokKey, setGrokKey] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const themePreference = useSyncExternalStore(subscribeTheme, getThemePreference, getThemePreference);


  const selected: Provider | null = config.useMockAgents
    ? "demo"
    : config.llmProvider === "codex" ||
        config.llmProvider === "openai" ||
        config.llmProvider === "anthropic" ||
        config.llmProvider === "omniroute" ||
        config.llmProvider === "meridian"
      ? config.llmProvider
      : null;

  const loadConfig = useCallback(async () => {
    try {
      const next = ((await api()?.getConfig?.()) ?? {}) as ConfigShape;
      setConfig(next);
      setLocalUrl((next.omnirouteBaseUrl as string) || "http://127.0.0.1:11434/v1");
      setLocalModel((next.omnirouteModel as string) || "");
      return next;
    } catch {
      setError("Settings could not be loaded.");
      return {} as ConfigShape;
    }
  }, []);

  const loadCodex = useCallback(async () => {
    if (!api()?.getCodexStatus) {
      setCodex(null);
      return false;
    }
    setCodexChecking(true);
    try {
      const status = (await api().getCodexStatus()) as CodexStatus;
      setCodex(status ?? null);
      return Boolean(status?.authenticated);
    } catch {
      setCodex(null);
      return false;
    } finally {
      setCodexChecking(false);
    }
  }, []);

  const loadGrok = useCallback(async () => {
    if (!api()?.getGrokStatus) {
      setGrok(null);
      return;
    }
    setGrokChecking(true);
    try {
      setGrok(((await api().getGrokStatus()) as GrokStatus) ?? null);
    } catch {
      setGrok(null);
    } finally {
      setGrokChecking(false);
    }
  }, []);

  useEffect(() => {
    void loadConfig();
    void loadCodex();
  }, [loadConfig, loadCodex]);

  useEffect(() => {
    if (section === "ai") void loadGrok();
  }, [section, loadGrok]);

  const save = async (patch: ConfigShape, done: string) => {
    const current = ((await api()?.getConfig?.()) ?? {}) as ConfigShape;
    await api()?.saveConfig?.({ ...current, ...patch });
    await loadConfig();
    await onConnectionChanged();
    setMessage(done);
    setError(null);
  };

  const run = async (id: string, task: () => Promise<void>, failure: string) => {
    setBusy(id);
    setMessage(null);
    setError(null);
    try {
      await task();
    } catch (cause) {
      setError(cause instanceof Error && cause.message && cause.message.length < 160 ? cause.message : failure);
    } finally {
      setBusy(null);
    }
  };

  // While the browser sign-in is open, keep checking until it completes.
  useEffect(() => {
    if (!loginPending) return;
    const timer = window.setInterval(() => {
      void loadCodex().then(async (connected) => {
        if (connected) {
          setLoginPending(false);
          await save({ llmProvider: "codex", useMockAgents: false }, "ChatGPT is connected and will be used for analyses.");
        }
      });
    }, 2500);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loginPending, loadCodex]);

  const connectCodex = () =>
    run(
      "codex",
      async () => {
        if (codex?.authenticated) {
          await save({ llmProvider: "codex", useMockAgents: false }, "ChatGPT will be used for analyses.");
          return;
        }
        if (!api()?.startCodexLogin) {
          throw new Error("ChatGPT sign-in is not available in this build. Use an API key instead.");
        }
        setMessage("Your browser is opening so you can sign in to ChatGPT. Come back here when you are done.");
        setLoginPending(true);
        try {
          await api().startCodexLogin();
        } catch (cause) {
          setLoginPending(false);
          throw cause;
        }
      },
      "The sign-in could not be started. Try again."
    );

  const saveKey = (provider: "openai" | "anthropic") => async (event: React.FormEvent) => {
    event.preventDefault();
    const problem = keyProblem(provider, keyValue);
    if (problem) {
      setFormError(problem);
      return;
    }
    setFormError(null);
    await run(
      provider,
      async () => {
        await save(
          provider === "openai"
            ? { llmProvider: "openai", openaiApiKey: keyValue.trim(), useMockAgents: false }
            : { llmProvider: "anthropic", anthropicApiKey: keyValue.trim(), useMockAgents: false },
          `${provider === "openai" ? "OpenAI" : "Claude"} key saved. It will be used for analyses.`
        );
        setKeyValue("");
        setOpenForm(null);
      },
      "The key could not be saved. Try again."
    );
  };

  const saveLocal = async (event: React.FormEvent) => {
    event.preventDefault();
    const address = localUrl.trim();
    let addressOk = false;
    try {
      const parsed = new URL(address);
      // One clean http(s) address: no spaces and no second address pasted on the end.
      addressOk =
        (parsed.protocol === "http:" || parsed.protocol === "https:") &&
        !/\s/.test(address) &&
        (address.match(/https?:\/\//gi) ?? []).length === 1;
    } catch {
      addressOk = false;
    }
    if (!addressOk) {
      setFormError("Enter the address your local AI listens on, for example http://127.0.0.1:11434/v1");
      return;
    }
    setFormError(null);
    await run(
      "omniroute",
      async () => {
        await save(
          {
            llmProvider: "omniroute",
            omnirouteBaseUrl: localUrl.trim().replace(/\/$/, ""),
            omnirouteModel: localModel.trim() || "auto",
            useMockAgents: false,
          },
          "Local AI selected. Keep it running while you analyse."
        );
        setOpenForm(null);
      },
      "Local AI could not be selected. Try again."
    );
  };

  const toggleForm = (provider: Provider) => {
    setFormError(null);
    setKeyValue("");
    setOpenForm((current) => (current === provider ? null : provider));
  };

  const SelectedBadge = () => (
    <span className="badge badge--go">
      <Icon name="check" size={13} /> In use
    </span>
  );

  const codexInstalled = codex?.installed !== false && codex !== null;

  return (
    <div className="settings">
      {onBack && (
        <button type="button" className="back-link" onClick={onBack}>
          <Icon name="arrowLeft" size={16} />
          {backLabel}
        </button>
      )}
      <header className="page-head">
        <div>
          <h1>Settings</h1>
          <p>Choose which AI does the analysis, see where your data goes, and pick a colour theme.</p>
        </div>
      </header>

      <div className="tabs" role="tablist" aria-label="Settings sections">
        {SECTIONS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            id={`settings-tab-${item.id}`}
            aria-selected={section === item.id}
            aria-controls={`settings-panel-${item.id}`}
            className={`tabs__tab ${section === item.id ? "is-active" : ""}`}
            onClick={() => onSectionChange(item.id)}
          >
            <Icon name={item.icon} size={16} />
            {item.label}
          </button>
        ))}
      </div>

      {section === "ai" && (
        <section id="settings-panel-ai" role="tabpanel" aria-labelledby="settings-tab-ai" className="settings__panel">
          <div className={`status-banner status-banner--${connection.kind}`} role="status">
            <span
              className={`dot dot--${connection.kind === "ready" ? "go" : connection.kind === "demo" ? "hold" : "pending"}`}
              aria-hidden="true"
            />
            <div>
              <strong>{connection.label}</strong>
              <p>{connection.detail}</p>
            </div>
          </div>

          {message && (
            <p className="notice notice--good" role="status">
              <Icon name="circleCheck" size={16} />
              {message}
            </p>
          )}
          {error && (
            <p className="notice notice--bad" role="alert">
              <Icon name="alert" size={16} />
              {error}
            </p>
          )}

          {onGuidedSetup && (
            <div className="setup-prompt">
              <div>
                <strong>Not sure which to pick?</strong>
                <p>Guided setup finds AI already on this computer and tests it before saving.</p>
              </div>
              <button type="button" className="btn btn--secondary" onClick={onGuidedSetup}>
                Run guided setup
              </button>
            </div>
          )}

          <h2 className="settings__subhead">Choose one</h2>
          <ul className="provider-list">
            <li className={`provider ${selected === "codex" ? "is-selected" : ""}`}>
              <div className="provider__head">
                <div>
                  <h3>
                    ChatGPT account <span className="badge">Easiest</span>
                  </h3>
                  <p>
                    Sign in with the ChatGPT plan you already pay for. No API key and no extra bill. Uses OpenAI’s
                    Codex helper app.
                  </p>
                  <p className="provider__state">
                    {codexChecking
                      ? "Checking this computer…"
                      : !codexInstalled
                        ? "The Codex helper is not installed yet."
                        : codex?.authenticated
                          ? `Signed in${codex.accountLabel ? ` as ${codex.accountLabel}` : ""}${codex.planType ? ` · ${codex.planType}` : ""}`
                          : "Installed. Not signed in yet."}
                  </p>
                </div>
                <div className="provider__action">
                  {selected === "codex" && codex?.authenticated ? (
                    <SelectedBadge />
                  ) : codexInstalled ? (
                    <button
                      type="button"
                      className="btn btn--primary"
                      onClick={() => void connectCodex()}
                      disabled={busy === "codex" || loginPending || codexChecking}
                    >
                      {loginPending ? "Waiting for sign-in…" : codex?.authenticated ? "Use ChatGPT" : "Sign in with ChatGPT"}
                    </button>
                  ) : (
                    <button type="button" className="btn btn--secondary" onClick={() => toggleForm("codex")} aria-expanded={openForm === "codex"}>
                      How to install
                    </button>
                  )}
                </div>
              </div>
              {openForm === "codex" && !codexInstalled && (
                <div className="provider__form">
                  <ol className="steps">
                    <li>
                      Install <a href="https://nodejs.org" target="_blank" rel="noreferrer">Node.js</a> if you do not have it.
                    </li>
                    <li>
                      Open a terminal and run: <code>npm install -g @openai/codex</code>
                    </li>
                    <li>Come back and press “Check again”.</li>
                  </ol>
                  <button type="button" className="btn btn--secondary" onClick={() => void loadCodex()} disabled={codexChecking}>
                    {codexChecking ? "Checking…" : "Check again"}
                  </button>
                </div>
              )}
            </li>

            {(["openai", "anthropic"] as const).map((provider) => {
              const name = provider === "openai" ? "OpenAI API key" : "Claude (Anthropic) API key";
              const hasKey = Boolean(provider === "openai" ? config.openaiApiKey : config.anthropicApiKey);
              const inputId = `settings-key-${provider}`;
              return (
                <li key={provider} className={`provider ${selected === provider ? "is-selected" : ""}`}>
                  <div className="provider__head">
                    <div>
                      <h3>{name}</h3>
                      <p>
                        {provider === "openai"
                          ? "Pay OpenAI per use. Also enables AI concept images."
                          : "Pay Anthropic per use for Claude models."}
                      </p>
                      <p className="provider__state">{hasKey ? "A key is saved on this computer." : "No key saved."}</p>
                    </div>
                    <div className="provider__action">
                      {selected === provider && hasKey ? (
                        <>
                          <SelectedBadge />
                          <button type="button" className="btn btn--ghost btn--sm" onClick={() => toggleForm(provider)} aria-expanded={openForm === provider}>
                            Replace key
                          </button>
                        </>
                      ) : hasKey ? (
                        <>
                          <button
                            type="button"
                            className="btn btn--primary"
                            disabled={busy === provider}
                            onClick={() =>
                              void run(
                                provider,
                                () => save({ llmProvider: provider, useMockAgents: false }, `${provider === "openai" ? "OpenAI" : "Claude"} will be used for analyses.`),
                                "That could not be selected. Try again."
                              )
                            }
                          >
                            Use this
                          </button>
                          <button type="button" className="btn btn--ghost btn--sm" onClick={() => toggleForm(provider)} aria-expanded={openForm === provider}>
                            Replace key
                          </button>
                        </>
                      ) : (
                        <button type="button" className="btn btn--secondary" onClick={() => toggleForm(provider)} aria-expanded={openForm === provider}>
                          Add key
                        </button>
                      )}
                    </div>
                  </div>
                  {openForm === provider && (
                    <form className="provider__form" onSubmit={saveKey(provider)} noValidate>
                      <div className="field">
                        <label htmlFor={inputId}>{provider === "openai" ? "OpenAI" : "Anthropic"} API key</label>
                        <p className="field__hint" id={`${inputId}-hint`}>
                          Create one at{" "}
                          <a
                            href={provider === "openai" ? "https://platform.openai.com/api-keys" : "https://console.anthropic.com/settings/keys"}
                            target="_blank"
                            rel="noreferrer"
                          >
                            {provider === "openai" ? "platform.openai.com/api-keys" : "console.anthropic.com"}
                          </a>
                          . It is stored encrypted on this computer and never shown again.
                        </p>
                        <input
                          id={inputId}
                          type="password"
                          value={keyValue}
                          autoComplete="off"
                          spellCheck={false}
                          autoFocus
                          placeholder={provider === "openai" ? "sk-…" : "sk-ant-…"}
                          aria-describedby={`${inputId}-hint${formError ? ` ${inputId}-error` : ""}`}
                          aria-invalid={formError ? true : undefined}
                          onChange={(event) => {
                            setKeyValue(event.target.value);
                            setFormError(null);
                          }}
                        />
                        {formError && (
                          <p id={`${inputId}-error`} className="field__error" role="alert">
                            <Icon name="alert" size={14} />
                            {formError}
                          </p>
                        )}
                      </div>
                      <div className="provider__form-actions">
                        <button type="submit" className="btn btn--primary" disabled={busy === provider}>
                          {busy === provider ? "Saving…" : "Save and use"}
                        </button>
                        <button type="button" className="btn btn--ghost" onClick={() => toggleForm(provider)}>
                          Cancel
                        </button>
                      </div>
                    </form>
                  )}
                </li>
              );
            })}

            <li className={`provider ${selected === "meridian" ? "is-selected" : ""}`}>
              <div className="provider__head">
                <div>
                  <h3>Claude account</h3>
                  <p>
                    Sign in with the Claude plan you already pay for. No API key. Works through Claude Code and the
                    Meridian helper on this computer.
                  </p>
                  <p className="provider__state">
                    {selected === "meridian"
                      ? "In use. The helper starts automatically when an analysis runs."
                      : "Guided setup checks the helpers are installed and tests the sign-in."}
                  </p>
                </div>
                <div className="provider__action">
                  {selected === "meridian" ? (
                    <span className="badge badge--go">
                      <Icon name="check" size={12} /> In use
                    </span>
                  ) : (
                    onGuidedSetup && (
                      <button type="button" className="btn btn--secondary" onClick={onGuidedSetup}>
                        Set up
                      </button>
                    )
                  )}
                </div>
              </div>
            </li>

            <li className={`provider ${selected === "omniroute" ? "is-selected" : ""}`}>
              <div className="provider__head">
                <div>
                  <h3>
                    Local AI on this computer <span className="badge">Most private</span>
                  </h3>
                  <p>
                    Use Ollama, LM Studio, OmniRoute or any OpenAI-compatible server running on your machine. Nothing
                    leaves your computer. Results depend on the model you run.
                  </p>
                  {selected === "omniroute" && (
                    <p className="provider__state">Using {String(config.omnirouteBaseUrl ?? "")}</p>
                  )}
                </div>
                <div className="provider__action">
                  {selected === "omniroute" && <SelectedBadge />}
                  <button type="button" className="btn btn--secondary" onClick={() => toggleForm("omniroute")} aria-expanded={openForm === "omniroute"}>
                    {selected === "omniroute" ? "Change" : "Set up"}
                  </button>
                </div>
              </div>
              {openForm === "omniroute" && (
                <form className="provider__form" onSubmit={saveLocal} noValidate>
                  <div className="field">
                    <label htmlFor="settings-local-url">Server address</label>
                    <p className="field__hint">
                      Ollama: http://127.0.0.1:11434/v1 · LM Studio: http://127.0.0.1:1234/v1 · OmniRoute:
                      http://127.0.0.1:20128/v1
                    </p>
                    <input
                      id="settings-local-url"
                      type="url"
                      value={localUrl}
                      spellCheck={false}
                      onChange={(event) => {
                        setLocalUrl(event.target.value);
                        setFormError(null);
                      }}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="settings-local-model">Model</label>
                    <p className="field__hint">
                      Ask the server what it has, then pick one. Leave empty for the server default.
                    </p>
                    <div className="field__row">
                      <input
                        id="settings-local-model"
                        type="text"
                        value={localModel}
                        spellCheck={false}
                        placeholder="auto"
                        list="settings-local-model-options"
                        onChange={(event) => setLocalModel(event.target.value)}
                      />
                      <button
                        type="button"
                        className="btn btn--secondary"
                        disabled={localProbe === "checking" || !localUrl.trim()}
                        onClick={async () => {
                          setLocalProbe("checking");
                          setFormError(null);
                          try {
                            const found = (await api()?.listLocalModels?.(localUrl.trim())) ?? [];
                            setLocalModels(found);
                            setLocalProbe("idle");
                            // One model means there is nothing to choose, so choose it.
                            if (found.length === 1 && !localModel.trim()) setLocalModel(found[0]);
                          } catch (error) {
                            setLocalModels(null);
                            setLocalProbe("failed");
                            setFormError(error instanceof Error ? error.message : "Could not reach that server.");
                          }
                        }}
                      >
                        {localProbe === "checking" ? "Checking…" : "Find models"}
                      </button>
                    </div>
                    {/* A datalist keeps the field typeable, which matters for a
                        server that lists nothing but still serves a model. */}
                    <datalist id="settings-local-model-options">
                      {(localModels ?? []).map((name) => (
                        <option key={name} value={name} />
                      ))}
                    </datalist>
                    {localModels !== null && (
                      <p className="field__hint">
                        {localModels.length === 0
                          ? "That server answered but listed no models."
                          : `Found ${localModels.length}: ${localModels.slice(0, 6).join(", ")}${localModels.length > 6 ? "…" : ""}`}
                      </p>
                    )}
                  </div>
                  {formError && (
                    <p className="field__error" role="alert">
                      <Icon name="alert" size={14} />
                      {formError}
                    </p>
                  )}
                  <div className="provider__form-actions">
                    <button type="submit" className="btn btn--primary" disabled={busy === "omniroute"}>
                      {busy === "omniroute" ? "Saving…" : "Save and use"}
                    </button>
                    <button type="button" className="btn btn--ghost" onClick={() => toggleForm("omniroute")}>
                      Cancel
                    </button>
                  </div>
                </form>
              )}
            </li>

            <li className={`provider ${selected === "demo" ? "is-selected" : ""}`}>
              <div className="provider__head">
                <div>
                  <h3>Demo mode</h3>
                  <p>
                    See how the app works with built-in sample results. No account, nothing sent anywhere. Not a real
                    assessment of your idea.
                  </p>
                </div>
                <div className="provider__action">
                  {selected === "demo" ? (
                    <SelectedBadge />
                  ) : (
                    <button
                      type="button"
                      className="btn btn--secondary"
                      disabled={busy === "demo"}
                      onClick={() =>
                        void run("demo", () => save({ useMockAgents: true }, "Demo mode is on."), "Demo mode could not be turned on.")
                      }
                    >
                      Use demo mode
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    disabled={busy === "sample"}
                    onClick={() => void run("sample", onTryDemo, "The sample could not be started.")}
                  >
                    {busy === "sample" ? "Starting…" : "Watch a sample analysis"}
                  </button>
                </div>
              </div>
            </li>
          </ul>

          <h2 className="settings__subhead">Online research</h2>
          <div className="card prose research">
            <p>
              Let the analysis look up what already exists, so the originality score rests on real sources and not
              only on what the AI remembers. Only short search phrases are sent, never your full idea. If you set up
              patent search, it is sent the idea's summary.
            </p>
            <div className="research__options" role="radiogroup" aria-label="Online research">
              {(
                [
                  ["off", "Off", "Nothing is looked up. The AI relies on its own knowledge."],
                  ["basic", "Free sources", "Wikipedia and published research (Crossref). No account needed."],
                  [
                    "browser",
                    "Built-in web search",
                    "Searches the web and reads the most relevant pages using the app’s own research browser. No account or key.",
                  ],
                  ["web", "Web search with a key", "Live web results through Tavily, a search service for AI. Needs your own Tavily key."],
                ] as const
              ).map(([value, label, detail]) => (
                <label key={value} className={`setup-option ${researchMode === value ? "is-selected" : ""}`}>
                  <input
                    type="radio"
                    name="research-mode"
                    checked={researchMode === value}
                    onChange={() =>
                      void run(
                        "research",
                        () => save({ researchMode: value }, `Online research: ${label.toLowerCase()}.`),
                        "That setting could not be saved. Try again."
                      )
                    }
                  />
                  <span className="setup-option__text">
                    <strong>{label}</strong>
                    <small>{detail}</small>
                  </span>
                </label>
              ))}
            </div>
            {researchMode === "browser" && (
              <div className="research__browser">
                <p>
                  <strong>
                    {researchBrowser === "chrome"
                      ? "Using the Chrome, Edge or Chromium installed on this computer, without a window."
                      : researchBrowser === "desktop"
                        ? "Forge has its own research browser built in."
                        : "No browser was found for research, so only the free sources will be used."}
                  </strong>{" "}
                  {researchBrowser === "desktop" &&
                    "It is separate from every other browser on this computer, with its own profile, and is used only for research."}
                </p>
                {researchBrowser === "desktop" && (
                  <label className="consent">
                    <input
                      type="checkbox"
                      checked={config.researchBrowserVisible !== false}
                      onChange={(event) =>
                        void run(
                          "research-visible",
                          () =>
                            save(
                              { researchBrowserVisible: event.target.checked },
                              event.target.checked
                                ? "The research browser will be shown while it works."
                                : "The research browser will work out of sight."
                            ),
                          "That setting could not be saved. Try again."
                        )
                      }
                    />
                    <span>
                      <strong>Show the research browser while it works.</strong> A window opens beside the app so you
                      can watch which pages the AI reads. It never takes over your keyboard.
                    </span>
                  </label>
                )}
              </div>
            )}
            {researchMode !== "off" && (
              <div className="research__trial">
                <button
                  type="button"
                  className="btn btn--secondary"
                  disabled={busy === "trial"}
                  onClick={() =>
                    void run(
                      "trial",
                      async () => {
                        setTrial(null);
                        const result = await (api() as any)?.testResearch?.("bicycle tyre pressure sensor");
                        if (!result) throw new Error("The test search is not available in this build.");
                        setTrial(result);
                      },
                      "The test search could not be run."
                    )
                  }
                >
                  {busy === "trial" ? "Searching…" : "Try a search"}
                </button>
                <span className="field__hint">Searches for “bicycle tyre pressure sensor” to show what the analysis will see.</span>
                {trial && (
                  <div role="status">
                    <p>
                      <strong>
                        {trial.hits.length > 0
                          ? `Found ${trial.hits.length} results from ${trial.sources.join(", ")}${
                              trial.pagesRead ? `, and read ${trial.pagesRead} of the pages` : ""
                            }.`
                          : "Nothing came back."}
                      </strong>{" "}
                      {trial.problems.join(" ")}
                    </p>
                    {trial.browser === "desktop" && trial.problems.some((problem) => /blocked/.test(problem)) && (
                      <p>
                        <button
                          type="button"
                          className="link-button"
                          onClick={() => void (api() as any)?.openResearchBrowser?.()}
                        >
                          Open the research browser
                        </button>{" "}
                        If a search engine asks you to prove you are human, do it once there, then try again.
                      </p>
                    )}
                    <ul className="research__hits">
                      {trial.hits.slice(0, 5).map((hit) => (
                        <li key={hit.url ?? hit.title}>
                          {hit.url ? (
                            <a href={hit.url} target="_blank" rel="noreferrer">
                              {hit.title}
                            </a>
                          ) : (
                            hit.title
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
            {researchMode === "web" && (
              <form
                className="research__key"
                onSubmit={(event) => {
                  event.preventDefault();
                  const value = searchKey.trim();
                  if (!value) return;
                  void run(
                    "search-key",
                    async () => {
                      await save({ searchApiKey: value }, "Search key saved.");
                      setSearchKey("");
                    },
                    "The key could not be saved. Try again."
                  );
                }}
              >
                <div className="field">
                  <label htmlFor="search-key">Tavily search key</label>
                  <p className="field__hint">
                    {config.searchApiKey
                      ? "A key is saved. Paste a new one to replace it."
                      : "Without a key, only the free sources are used."}{" "}
                    Get a key at{" "}
                    <a href="https://tavily.com" target="_blank" rel="noreferrer">
                      tavily.com
                    </a>
                    .
                  </p>
                  <input
                    id="search-key"
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    value={searchKey}
                    onChange={(event) => setSearchKey(event.target.value)}
                    placeholder="tvly-…"
                  />
                </div>
                <button type="submit" className="btn btn--secondary" disabled={!searchKey.trim() || busy === "search-key"}>
                  Save key
                </button>
              </form>
            )}
          </div>
          <h2 className="settings__subhead">Exploration depth</h2>
          <div className="card prose research">
            <p>
              Autonomous exploration asks the AI to propose many different approaches to your idea, then runs real lab
              tools on each one and picks the best. More candidates means more chances to find something that actually
              works — at the cost of time and AI tokens.
            </p>
            <div className="research__options" role="radiogroup" aria-label="Exploration depth">
              {(
                [
                  ["fast", "Fast", "12 candidates across 2 rounds. About 10 minutes. Enough to compare a handful of serious directions."],
                  ["standard", "Standard", "36 candidates across 3 rounds. About 30 minutes. Explores side-branches a fast run would miss."],
                  ["deep", "Deep", "100 candidates across 4 rounds. About 90 minutes. The way a research lab would explore the solution space — many directions, each pressure-tested with real tools."],
                ] as const
              ).map(([value, label, detail]) => (
                <label key={value} className={`setup-option ${explorerDepth === value ? "is-selected" : ""}`}>
                  <input
                    type="radio"
                    name="explorer-depth"
                    checked={explorerDepth === value}
                    onChange={() =>
                      void run(
                        "explorer-depth",
                        () => save({ explorerDepth: value }, `Exploration depth: ${label.toLowerCase()}.`),
                        "That setting could not be saved. Try again."
                      )
                    }
                  />
                  <span className="setup-option__text">
                    <strong>{label}</strong>
                    <small>{detail}</small>
                  </span>
                </label>
              ))}
            </div>
          </div>

          <h2 className="settings__subhead">Images and video (Grok)</h2>
          <div className="card prose research">
            <p>
              Grok Imagine makes concept images of your idea and short concept videos you can share. Connect your own
              Grok account through the Grok CLI, or use an xAI API key.
            </p>
            <p className="tests__fine" role="status">
              {grokChecking
                ? "Checking Grok…"
                : !grok
                  ? "Grok is not available in this build."
                  : grok.auth === "api-key"
                    ? grok.apiKeySaved
                      ? "Using your xAI API key."
                      : "No xAI API key saved yet."
                    : grok.signedInAs
                      ? `Grok CLI ${grok.cliVersion ?? ""} signed in as ${grok.signedInAs}${grok.cliWhere === "wsl" ? " (inside WSL)" : ""}.`
                      : grok.problem}
            </p>
            <div className="research__options" role="radiogroup" aria-label="How to connect Grok">
              {(
                [
                  [
                    "cli",
                    "Grok CLI sign-in (experimental)",
                    "Uses the Grok CLI already signed in on this computer, with your SuperGrok or xAI account. Forge runs it in the background with only the image and video tools switched on, and never reads its tokens. xAI may change whether its sign-in can be used this way.",
                  ],
                  [
                    "api-key",
                    "xAI API key",
                    "Pay xAI per image or video. The supported route; the key is stored encrypted on this computer.",
                  ],
                ] as const
              ).map(([value, label, detail]) => (
                <label
                  key={value}
                  className={`setup-option ${(grok?.auth ?? config.grokAuth ?? "cli") === value ? "is-selected" : ""}`}
                >
                  <input
                    type="radio"
                    name="grok-auth"
                    checked={(grok?.auth ?? config.grokAuth ?? "cli") === value}
                    onChange={() =>
                      void run(
                        "grok-auth",
                        async () => {
                          await save({ grokAuth: value }, `Grok will use the ${label.toLowerCase()}.`);
                          await loadGrok();
                        },
                        "That setting could not be saved. Try again."
                      )
                    }
                  />
                  <span className="setup-option__text">
                    <strong>{label}</strong>
                    <small>{detail}</small>
                  </span>
                </label>
              ))}
            </div>
            {(grok?.auth ?? config.grokAuth) === "api-key" && (
              <form
                className="provider__form"
                noValidate
                onSubmit={(event) => {
                  event.preventDefault();
                  const key = grokKey.trim();
                  if (!/^xai-[A-Za-z0-9]{20,}$/.test(key)) {
                    setFormError("An xAI API key starts with xai- . Copy it from console.x.ai.");
                    return;
                  }
                  setFormError(null);
                  void run(
                    "grok-key",
                    async () => {
                      await save({ grokApiKey: key, grokAuth: "api-key" }, "xAI key saved.");
                      setGrokKey("");
                      await loadGrok();
                    },
                    "The key could not be saved. Try again."
                  );
                }}
              >
                <div className="field">
                  <label htmlFor="settings-grok-key">xAI API key</label>
                  <p className="field__hint" id="settings-grok-key-hint">
                    Create one at{" "}
                    <a href="https://console.x.ai" target="_blank" rel="noreferrer">
                      console.x.ai
                    </a>
                    . It is stored encrypted on this computer and never shown again.
                  </p>
                  <input
                    id="settings-grok-key"
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder={grok?.apiKeySaved ? "A key is saved. Paste a new one to replace it." : "xai-…"}
                    aria-describedby={`settings-grok-key-hint${formError ? " settings-grok-key-error" : ""}`}
                    aria-invalid={formError ? true : undefined}
                    value={grokKey}
                    onChange={(event) => {
                      setGrokKey(event.target.value);
                      setFormError(null);
                    }}
                  />
                  {formError && (
                    <p id="settings-grok-key-error" className="field__error" role="alert">
                      <Icon name="alert" size={14} />
                      {formError}
                    </p>
                  )}
                </div>
                <button type="submit" className="primary" disabled={busy === "grok-key" || !grokKey.trim()}>
                  Save key
                </button>
              </form>
            )}
            <label className="consent">
              <input
                type="checkbox"
                checked={config.imageProvider === "grok"}
                onChange={(event) =>
                  void run(
                    "grok-images",
                    () =>
                      save(
                        { imageProvider: event.target.checked ? "grok" : "openai" },
                        event.target.checked
                          ? "Concept images will be made with Grok."
                          : "Concept images will be made with OpenAI when a key is saved."
                      ),
                    "That setting could not be saved. Try again."
                  )
                }
              />
              <span>
                <strong>Use Grok for concept images.</strong> Concept videos always use Grok. The text of your idea
                summary is sent to xAI to make them.
              </span>
            </label>
            <button type="button" className="ghost" onClick={() => void loadGrok()} disabled={grokChecking}>
              {grokChecking ? "Checking…" : "Check again"}
            </button>
          </div>

          <h2 className="settings__subhead">GPU acceleration (experimental)</h2>
          <p className="settings__hint">
            The deep-learning labs are newer and less tested than the rest of Forge. Boltz-2 is good at putting
            candidate molecules in the right order, but its affinity numbers are not calibrated potencies — against a
            target we checked, a drug measured at 0.04 µM came back as 17 µM. Forge uses it to rank shortlists and
            never shows its output as a predicted concentration. For a real potency figure you need a lab assay.
          </p>
          <GpuRuntimeCard />
          <div className="card prose research" style={{ marginTop: 10 }}>
            <label className="consent">
              <input
                type="checkbox"
                checked={config.allowMsaServer === true}
                onChange={(event) =>
                  void run(
                    "msa-server",
                    () =>
                      save(
                        { allowMsaServer: event.target.checked },
                        event.target.checked
                          ? "Protein sequences may be sent to the alignment server."
                          : "Protein sequences will stay on this computer."
                      ),
                    "That setting could not be saved. Try again."
                  )
                }
              />
              <span>
                <strong>Let the binding-affinity lab send protein sequences to a public alignment server.</strong> The
                Boltz-2 model needs an evolutionary alignment of your protein, and building one here would mean
                downloading a database of hundreds of gigabytes. The practical alternative is the free MMseqs2 server
                at colabfold.com — but that means the protein sequence leaves this computer. Leave this off if you are
                working on an unpublished target. With it off, Forge uses classical docking instead, which runs
                entirely on your machine.
              </span>
            </label>
          </div>

          <h2 className="settings__subhead">Lab packs (real-world simulations)</h2>
          <LabPacksCard />

          <h2 className="settings__subhead">Numerical tests and critical review</h2>
          <div className="card prose research">
            <p>
              Every analysis builds a small numerical model of your idea, runs it through 20,000 calculated trials with
              realistic ranges, and then has a sceptical reviewer attack the result while an adjudicator decides which
              objections stand. Scores are lowered when they do.
            </p>
            <label className="consent">
              <input
                type="checkbox"
                checked={config.reviewWithSecondAi === true}
                onChange={(event) =>
                  void run(
                    "second-ai",
                    () =>
                      save(
                        { reviewWithSecondAi: event.target.checked },
                        event.target.checked
                          ? "A second AI will act as the sceptical reviewer when a key for one is saved."
                          : "The same AI will play both reviewer and adjudicator."
                      ),
                    "That setting could not be saved. Try again."
                  )
                }
              />
              <span>
                <strong>Use a second AI company as the sceptical reviewer.</strong> If you have saved a key for a
                different provider than the one doing the analysis (OpenAI and Anthropic), the review is done by that
                other AI, so one model checks another. Your idea summary is sent to that provider too. Without a second
                key, the same AI plays both roles.
              </span>
            </label>
          </div>
          <p className="settings__foot">
            Patent search, image generation, 3D and simulation engines can be tuned per project under{" "}
            <strong>Show more detail → Advanced settings</strong>.
          </p>
        </section>
      )}

      {section === "privacy" && (
        <section id="settings-panel-privacy" role="tabpanel" aria-labelledby="settings-tab-privacy" className="settings__panel">
          <div className="card prose">
            <h2>Where your ideas go</h2>
            <ul className="check-list">
              <li>
                <Icon name="lock" size={18} />
                <span>
                  <strong>Stored on this computer</strong>
                  <small>Ideas, analyses, reports and generated files live in a local database. There is no Forge account or cloud.</small>
                </span>
              </li>
              <li>
                <Icon name="cpu" size={18} />
                <span>
                  <strong>Sent only to the AI you choose</strong>
                  <small>
                    During an analysis your idea text goes to the provider selected under AI connection. With Local AI
                    or demo mode it does not leave your machine.
                  </small>
                </span>
              </li>
              <li>
                <Icon name="shield" size={18} />
                <span>
                  <strong>No tracking</strong>
                  <small>The app collects no analytics or usage data. API keys are stored encrypted where your system supports it.</small>
                </span>
              </li>
            </ul>
          </div>
          <div className="card prose">
            <h2>Updates</h2>
            <label className="consent">
              <input
                type="checkbox"
                checked={config.checkForUpdates !== false}
                onChange={(event) =>
                  void run(
                    "updates",
                    () =>
                      save(
                        { checkForUpdates: event.target.checked },
                        event.target.checked ? "Update checks turned on." : "Update checks turned off."
                      ),
                    "That setting could not be saved. Try again."
                  )
                }
              />
              <span>
                <strong>Tell me when a new version is available.</strong> When the app starts it asks GitHub for the
                latest version number. Nothing about you or your ideas is sent, and updates are never installed
                automatically.
              </span>
            </label>
          </div>
          <div className="callout callout--hold">
            <Icon name="alert" size={20} />
            <div>
              <strong>Planning to patent this idea?</strong>
              <p>
                Sharing an invention before you file can affect whether it can be patented. To be safe, use Local AI, or
                an API key or business account whose provider does not train on your data, and speak to a patent
                attorney before you disclose it anywhere else.
              </p>
            </div>
          </div>
          <div className="card prose">
            <h2>What the results are — and are not</h2>
            <p>
              Forge gives decision support. It is not legal, patent, freedom-to-operate, safety, medical or
              engineering certification advice. “Simulation” means AI-assisted exploration of scenarios unless you have
              connected an external simulation engine. Verify important findings with a qualified professional before
              you spend money or file anything.
            </p>
          </div>
        </section>
      )}

      {section === "appearance" && (
        <section
          id="settings-panel-appearance"
          role="tabpanel"
          aria-labelledby="settings-tab-appearance"
          className="settings__panel"
        >
          <div className="card">
            <fieldset className="theme-picker" aria-describedby="theme-picker-hint">
              <legend>Theme</legend>
              <p className="theme-picker__hint" id="theme-picker-hint">
                Choose how Forge looks. This is saved on this computer.
              </p>
              <div className="theme-picker__options">
                {THEME_OPTIONS.map((option) => (
                  <label
                    key={option.value}
                    className={`theme-option ${themePreference === option.value ? "is-selected" : ""}`}
                  >
                    <input
                      type="radio"
                      name="theme-preference"
                      value={option.value}
                      checked={themePreference === option.value}
                      onChange={() => setThemePreference(option.value)}
                      aria-describedby={`theme-option-${option.value}-hint`}
                    />
                    <span className={`theme-option__preview theme-option__preview--${option.value}`} aria-hidden="true">
                      <span />
                      <span />
                    </span>
                    <span className="theme-option__text">
                      <strong>{option.label}</strong>
                      <small id={`theme-option-${option.value}-hint`}>{option.hint}</small>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          </div>
        </section>
      )}
    </div>
  );
};
