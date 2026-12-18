import React, { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "../common/Icon";

// Guided AI setup. It looks for connections that already exist on this
// computer, lets the person pick one (or add another), and proves it works
// with a real reply before saving. It never switches provider on its own, and
// every step can be skipped and changed later in Settings.

type Detected = {
  id: "codex" | "claude-signin" | "openai-env" | "anthropic-env" | "ollama" | "lmstudio";
  label: string;
  detail: string;
  models?: string[];
  baseUrl?: string;
};

type Candidate = {
  kind: "codex" | "claude-signin" | "openai" | "anthropic" | "local";
  apiKey?: string;
  useEnvKey?: boolean;
  baseUrl?: string;
  model?: string;
};

type TestResult = { ok: boolean; saved?: boolean; ms?: number; reply?: string; message?: string; detail?: string };

type SetupApi = {
  detectConnections?: () => Promise<Detected[]>;
  connectAi?: (payload: { candidate: Candidate; test?: boolean; save?: boolean }) => Promise<TestResult>;
  getCodexStatus?: () => Promise<{ installed?: boolean; authenticated?: boolean }>;
  startCodexLogin?: () => Promise<unknown>;
  getClaudeSigninStatus?: () => Promise<{
    gatewayInstalled: boolean;
    claudeInstalled: boolean;
    signedIn: boolean | "unknown";
    running: boolean;
  }>;
};

const api = () => window.forge as unknown as SetupApi | undefined;

type ChoiceId = Detected["id"] | "claude-setup" | "codex-signin" | "openai-key" | "anthropic-key" | "custom";

type GuidedSetupProps = {
  /** First launch shows a welcome; from Settings it is just "Guided setup". */
  firstRun: boolean;
  onConnected: () => void | Promise<void>;
  onUseDemo: () => void | Promise<void>;
  onSkip: () => void;
  onOpenSettings: () => void;
  onBack?: () => void;
  backLabel?: string;
};

export const GuidedSetup = ({
  firstRun,
  onConnected,
  onUseDemo,
  onSkip,
  onOpenSettings,
  onBack,
  backLabel = "Back to settings",
}: GuidedSetupProps) => {
  const [scanning, setScanning] = useState(true);
  const [detected, setDetected] = useState<Detected[]>([]);
  const [codexInstalled, setCodexInstalled] = useState(false);
  const [claude, setClaude] = useState<{ gatewayInstalled: boolean; claudeInstalled: boolean; signedIn: boolean | "unknown" } | null>(null);
  const [choice, setChoice] = useState<ChoiceId | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [address, setAddress] = useState("http://127.0.0.1:11434/v1");
  const [model, setModel] = useState("");
  const [phase, setPhase] = useState<"choose" | "testing" | "passed" | "failed" | "signin">("choose");
  const [result, setResult] = useState<TestResult | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const lastCandidate = useRef<Candidate | null>(null);

  const scan = useCallback(async (preferred?: ChoiceId) => {
    setScanning(true);
    try {
      const [found, codex, claudeStatus] = await Promise.all([
        api()?.detectConnections?.() ?? Promise.resolve([]),
        api()?.getCodexStatus?.().catch(() => null) ?? Promise.resolve(null),
        api()?.getClaudeSigninStatus?.().catch(() => null) ?? Promise.resolve(null),
      ]);
      setClaude(claudeStatus ?? null);
      setDetected(found ?? []);
      setCodexInstalled(Boolean(codex?.installed));
      // Preselect the first thing found: one click to finish, but still the person's choice.
      setChoice((current) => preferred ?? current ?? found?.[0]?.id ?? null);
      const first = (found ?? []).find((item) => item.id === (preferred ?? found?.[0]?.id));
      if (first?.models?.length) setModel(first.models[0]);
      return found ?? [];
    } catch {
      setDetected([]);
      return [];
    } finally {
      setScanning(false);
    }
  }, []);

  useEffect(() => {
    void scan();
  }, [scan]);

  // While the browser sign-in is open, keep looking for the finished sign-in.
  useEffect(() => {
    if (phase !== "signin") return;
    const timer = window.setInterval(() => {
      void scan("codex").then((found) => {
        if (found.some((item) => item.id === "codex")) setPhase("choose");
      });
    }, 3000);
    return () => window.clearInterval(timer);
  }, [phase, scan]);

  useEffect(() => {
    if (phase !== "choose") headingRef.current?.focus();
  }, [phase]);

  const pick = (id: ChoiceId) => {
    setChoice(id);
    setFieldError(null);
    setApiKey("");
    const found = detected.find((item) => item.id === id);
    setModel(found?.models?.[0] ?? "");
  };

  const buildCandidate = (): Candidate | null => {
    const found = detected.find((item) => item.id === choice);
    switch (choice) {
      case "codex":
        return { kind: "codex" };
      case "claude-signin":
        return { kind: "claude-signin" };
      case "openai-env":
        return { kind: "openai", useEnvKey: true };
      case "anthropic-env":
        return { kind: "anthropic", useEnvKey: true };
      case "ollama":
      case "lmstudio":
        return { kind: "local", baseUrl: found?.baseUrl, model: model || found?.models?.[0] };
      case "openai-key":
      case "anthropic-key":
        if (!apiKey.trim()) {
          setFieldError("Paste your API key first.");
          return null;
        }
        return { kind: choice === "openai-key" ? "openai" : "anthropic", apiKey: apiKey.trim() };
      case "custom":
        if (!/^https?:\/\/\S+$/i.test(address.trim())) {
          setFieldError("Enter the address your AI server listens on, for example http://127.0.0.1:11434/v1");
          return null;
        }
        return { kind: "local", baseUrl: address.trim(), model: model.trim() || undefined, apiKey: apiKey.trim() || undefined };
      default:
        return null;
    }
  };

  const connect = async (candidate: Candidate, test: boolean) => {
    lastCandidate.current = candidate;
    setPhase("testing");
    setResult(null);
    try {
      const outcome = (await api()?.connectAi?.({ candidate, test, save: true })) ?? {
        ok: false,
        message: "Setup is not available in this build. Use Settings instead.",
      };
      setResult(outcome);
      if (outcome.ok) {
        setPhase("passed");
        await onConnected();
      } else {
        setPhase("failed");
      }
    } catch (cause) {
      setResult({ ok: false, message: cause instanceof Error ? cause.message : "The connection could not be tested." });
      setPhase("failed");
    }
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (choice === "codex-signin") {
      setPhase("signin");
      void api()
        ?.startCodexLogin?.()
        .catch(() => {
          setPhase("choose");
          setFieldError("The sign-in could not be started. Try again, or use an API key.");
        });
      return;
    }
    const candidate = buildCandidate();
    if (candidate) void connect(candidate, true);
  };

  const chosenLabel =
    detected.find((item) => item.id === choice)?.label ??
    (choice === "claude-setup"
      ? "Claude"
      : choice === "openai-key"
      ? "OpenAI"
      : choice === "anthropic-key"
        ? "Claude"
        : choice === "custom"
          ? "Your AI server"
          : "ChatGPT");

  const others: { id: ChoiceId; label: string; detail: string; badge?: string }[] = [
    ...(!detected.some((item) => item.id === "codex")
      ? [
          {
            id: "codex-signin" as const,
            label: "Sign in with ChatGPT",
            detail: codexInstalled
              ? "Use the ChatGPT plan you already pay for. No API key and no extra bill."
              : "Needs OpenAI’s free Codex helper app, which is not installed yet. Settings shows how to add it.",
            badge: "Easiest",
          },
        ]
      : []),
    ...(!detected.some((item) => item.id === "claude-signin")
      ? [
          {
            id: "claude-setup" as const,
            label: "Sign in with Claude",
            detail: "Use the Claude plan you already pay for, through Claude Code. Needs two free helper tools.",
          },
        ]
      : []),
    ...(!detected.some((item) => item.id === "openai-env")
      ? [{ id: "openai-key" as const, label: "OpenAI API key", detail: "Paste a key from platform.openai.com. You pay OpenAI per use." }]
      : []),
    ...(!detected.some((item) => item.id === "anthropic-env")
      ? [{ id: "anthropic-key" as const, label: "Claude (Anthropic) API key", detail: "Paste a key from console.anthropic.com. You pay Anthropic per use." }]
      : []),
    {
      id: "custom" as const,
      label: "Another AI server",
      detail: "Any OpenAI-compatible address: Ollama, LM Studio, OpenRouter, a company gateway or your own server.",
      badge: "Most flexible",
    },
  ];

  const option = (item: { id: ChoiceId; label: string; detail: string; badge?: string }, found?: Detected) => (
    <li key={item.id}>
      <label className={`setup-option ${choice === item.id ? "is-selected" : ""}`}>
        <input type="radio" name="setup-choice" checked={choice === item.id} onChange={() => pick(item.id)} />
        <span className="setup-option__text">
          <strong>
            {item.label}
            {item.badge && <span className="badge">{item.badge}</span>}
            {found && <span className="badge badge--good">Found</span>}
          </strong>
          <small>{item.detail}</small>
        </span>
      </label>
      {choice === item.id && (
        <div className="setup-option__fields">
          {found?.models && found.models.length > 0 && (
            <div className="field">
              <label htmlFor="setup-model">Model</label>
              <select id="setup-model" value={model} onChange={(event) => setModel(event.target.value)}>
                {found.models.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
              <p className="field__hint">Larger models give better analyses. You can change this later in Settings.</p>
            </div>
          )}
          {(item.id === "openai-key" || item.id === "anthropic-key") && (
            <div className="field">
              <label htmlFor="setup-key">API key</label>
              <input
                id="setup-key"
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                placeholder={item.id === "openai-key" ? "sk-…" : "sk-ant-…"}
              />
              <p className="field__hint">Stored on this computer only, encrypted where your system supports it.</p>
            </div>
          )}
          {item.id === "custom" && (
            <>
              <div className="field">
                <label htmlFor="setup-address">Server address</label>
                <input
                  id="setup-address"
                  type="url"
                  spellCheck={false}
                  value={address}
                  onChange={(event) => setAddress(event.target.value)}
                  placeholder="http://127.0.0.1:11434/v1"
                />
              </div>
              <div className="field">
                <label htmlFor="setup-custom-model">Model name</label>
                <input
                  id="setup-custom-model"
                  type="text"
                  spellCheck={false}
                  value={model}
                  onChange={(event) => setModel(event.target.value)}
                  placeholder="for example llama3.2 or openai/gpt-4o"
                />
              </div>
              <div className="field">
                <label htmlFor="setup-custom-key">
                  API key <span className="field__required">Optional</span>
                </label>
                <input
                  id="setup-custom-key"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  value={apiKey}
                  onChange={(event) => setApiKey(event.target.value)}
                />
                <p className="field__hint">
                  Only needed for hosted services such as OpenRouter. Stored on this computer and sent only to the
                  address above.
                </p>
              </div>
            </>
          )}
          {item.id === "claude-setup" && (
            <div className="setup-steps">
              <p>Do these once in a terminal, then choose “Look again”:</p>
              <ol>
                <li className={claude?.claudeInstalled ? "is-done" : ""}>
                  Install Claude Code: <code>npm install -g @anthropic-ai/claude-code</code>
                </li>
                <li className={claude?.signedIn === true ? "is-done" : ""}>
                  Sign in: run <code>claude</code> and follow the sign-in prompt
                </li>
                <li className={claude?.gatewayInstalled ? "is-done" : ""}>
                  Install the Meridian helper: <code>npm install -g @rynfar/meridian</code>
                </li>
              </ol>
              <button type="button" className="btn btn--secondary btn--sm" onClick={() => void scan()}>
                Look again
              </button>
            </div>
          )}
          {item.id === "codex-signin" && !codexInstalled && (
            <button type="button" className="btn btn--secondary btn--sm" onClick={onOpenSettings}>
              Show install steps in Settings
            </button>
          )}
        </div>
      )}
    </li>
  );

  if (phase === "testing" || phase === "passed" || phase === "failed" || phase === "signin") {
    return (
      <div className="setup">
        <div className={`card setup__result setup__result--${phase}`} role={phase === "failed" ? "alert" : "status"}>
          {phase === "testing" && (
            <>
              <span className="run__spinner" aria-hidden="true" />
              <h1 ref={headingRef} tabIndex={-1}>
                Checking {chosenLabel}…
              </h1>
              <p>Sending one short test message to make sure it replies. This can take up to a minute.</p>
            </>
          )}
          {phase === "signin" && (
            <>
              <span className="run__spinner" aria-hidden="true" />
              <h1 ref={headingRef} tabIndex={-1}>
                Finish signing in in your browser
              </h1>
              <p>Your browser has opened the ChatGPT sign-in page. Come back here when you are done.</p>
              <div className="setup__actions">
                <button type="button" className="btn btn--ghost" onClick={() => setPhase("choose")}>
                  Cancel
                </button>
              </div>
            </>
          )}
          {phase === "passed" && (
            <>
              <Icon name="circleCheck" size={28} />
              <h1 ref={headingRef} tabIndex={-1}>
                {chosenLabel} is connected
              </h1>
              <p>
                {result?.reply
                  ? `It replied in ${(result.ms ?? 0) < 1000 ? "under a second" : `${((result.ms ?? 0) / 1000).toFixed(1)} seconds`}, so analyses will work.`
                  : "Saved without a test. If an analysis fails, come back and test the connection."}{" "}
                You can change this at any time in Settings.
              </p>
              <div className="setup__actions">
                <button type="button" className="btn btn--primary btn--lg" onClick={onSkip}>
                  {firstRun ? "Check my first idea" : "Done"}
                  <Icon name="arrowRight" size={18} />
                </button>
              </div>
            </>
          )}
          {phase === "failed" && (
            <>
              <Icon name="alert" size={28} />
              <h1 ref={headingRef} tabIndex={-1}>
                {chosenLabel} did not answer
              </h1>
              <p>{result?.message ?? "The connection could not be tested."}</p>
              {result?.detail && <p className="run__raw">Details: {result.detail}</p>}
              <p className="setup__fine">Nothing was saved, and no other AI was used instead.</p>
              <div className="setup__actions">
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={() => lastCandidate.current && void connect(lastCandidate.current, true)}
                >
                  Try again
                </button>
                <button type="button" className="btn btn--secondary" onClick={() => setPhase("choose")}>
                  Choose another
                </button>
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={() => lastCandidate.current && void connect(lastCandidate.current, false)}
                >
                  Use it anyway
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <form className="setup" onSubmit={submit} noValidate>
      {onBack && (
        <button type="button" className="back-link" onClick={onBack}>
          <Icon name="arrowLeft" size={16} />
          {backLabel}
        </button>
      )}
      <header className="page-head">
        <div>
          <h1>{firstRun ? "Welcome. Choose the AI that will check your ideas" : "Guided setup"}</h1>
          <p>
            Forge uses an AI account you control, so your ideas go only where you choose. Pick one below; it
            is tested before anything is saved, and you can change it later.
          </p>
        </div>
      </header>

      <section aria-labelledby="setup-found">
        <h2 id="setup-found" className="setup__heading">
          Found on this computer
        </h2>
        {scanning ? (
          <p className="setup__scan" role="status">
            <span className="run__spinner" aria-hidden="true" />
            Looking for AI that is already set up here…
          </p>
        ) : detected.length > 0 ? (
          <ul className="setup__list">{detected.map((item) => option(item, item))}</ul>
        ) : (
          <p className="setup__scan">
            Nothing found yet. That is normal on a new computer.{" "}
            <button type="button" className="link-button" onClick={() => void scan()}>
              Look again
            </button>
          </p>
        )}
      </section>

      <section aria-labelledby="setup-other">
        <h2 id="setup-other" className="setup__heading">
          {detected.length > 0 ? "Or connect something else" : "Connect an AI"}
        </h2>
        <ul className="setup__list">{others.map((item) => option(item))}</ul>
      </section>

      {fieldError && (
        <p className="field__error" role="alert">
          <Icon name="alert" size={16} />
          {fieldError}
        </p>
      )}

      <div className="setup__footer">
        <button type="submit" className="btn btn--primary btn--lg" disabled={!choice || scanning || choice === "claude-setup"}>
          {choice === "codex-signin" ? "Sign in with ChatGPT" : "Test and connect"}
          <Icon name="arrowRight" size={18} />
        </button>
        <button type="button" className="btn btn--ghost" onClick={() => void onUseDemo()}>
          Try demo mode first
        </button>
        <button type="button" className="btn btn--ghost" onClick={onSkip}>
          Skip for now
        </button>
      </div>
      <p className="setup__fine">
        <Icon name="lock" size={14} />
        The scan only reads what is on this computer. Demo mode uses built-in sample results and sends nothing anywhere.
      </p>
    </form>
  );
};
