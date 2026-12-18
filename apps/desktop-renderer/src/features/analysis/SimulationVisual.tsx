import React, { useEffect, useRef, useState } from "react";
import "./simulation-visual.css";
import { InfinityLoader } from "../common/InfinityLoader";
import { Details } from "../common/Details";

type SimulationVisualProps = {
  active: boolean;
  canvasRef?: React.MutableRefObject<HTMLCanvasElement | null>;
  images?: { id: string; src: string; label: string }[];
  activeImageId?: string | null;
  onSelectImage?: (id: string) => void;
  imageLoading?: boolean;
  telemetry?: {
    attempts: number;
    bestViability: number | null;
    focus: string | null;
    status: string;
  };
  networkStatus?: "online" | "offline" | "unknown";
  logEntries?: { message: string }[];
};

/** The scenario focus without its "(n/m)" counter or closing full stop; "Tried N" already counts. */
export const plainFocus = (focus: string | null | undefined) =>
  focus ? focus.replace(/\s*\(\d+\/\d+\)\s*$/, "").replace(/\.\s*$/, "") : focus ?? null;

/** What the scenario run is doing, in one plain line. */
export const scenarioStatus = (
  active: boolean,
  telemetry?: { attempts: number; bestViability: number | null; focus: string | null },
) => {
  // Not active means queued, finished, failed or stopped (nothing is ever
  // paused); the progress summary above says which.
  if (!active) return "Scenarios aren't running right now. The page above shows where the run is.";
  const attempts = telemetry?.attempts ?? 0;
  if (attempts === 0) return "Now: exploring scenarios. Getting the first one ready.";
  const best = telemetry?.bestViability;
  const tried = `Tried ${attempts} so far${best !== null && best !== undefined ? `; the best scores ${best}%` : ""}.`;
  const focusText = plainFocus(telemetry?.focus);
  const focus = focusText ? ` Looking at: ${focusText}.` : "";
  return `Now: exploring scenarios. ${tried}${focus}`;
};

type NodePoint = {
  x: number;
  y: number;
  seed: number;
};

type Particle = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  size: number;
};

const createNodes = (count: number) => {
  const nodes: NodePoint[] = [];
  for (let i = 0; i < count; i += 1) {
    nodes.push({
      x: Math.random(),
      y: Math.random(),
      seed: Math.random() * Math.PI * 2,
    });
  }
  return nodes;
};

const createParticles = (count: number) => {
  const particles: Particle[] = [];
  for (let i = 0; i < count; i += 1) {
    particles.push({
      x: Math.random() * 1.2 - 0.1,
      y: Math.random() * 1.2 - 0.1,
      vx: (Math.random() - 0.5) * 0.12,
      vy: (Math.random() - 0.5) * 0.12,
      life: Math.random() * 0.8 + 0.2,
      size: Math.random() * 2 + 0.6,
    });
  }
  return particles;
};

export const SimulationVisual = ({
  active,
  canvasRef,
  images = [],
  activeImageId,
  onSelectImage,
  imageLoading,
  telemetry,
  networkStatus = "unknown",
  logEntries = [],
}: SimulationVisualProps) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const localRef = useRef<HTMLCanvasElement | null>(null);
  const nodesRef = useRef<NodePoint[]>(createNodes(28));
  const particlesRef = useRef<Particle[]>(createParticles(22));
  const lastFrameRef = useRef<number>(0);
  const frameRef = useRef<number | null>(null);
  const audioRef = useRef<{
    ctx: AudioContext;
    analyser: AnalyserNode;
    stream: MediaStream;
    raf: number;
  } | null>(null);
  const [audioPulseEnabled, setAudioPulseEnabled] = useState(false);
  const [audioPulseError, setAudioPulseError] = useState<string | null>(null);
  const [labTick, setLabTick] = useState(0);
  const [cinematicMode, setCinematicMode] = useState(false);
  const [cameraMode, setCameraMode] = useState(false);

  const clamp = (value: number, min: number, max: number) =>
    Math.min(max, Math.max(min, value));

  useEffect(() => {
    const canvas = localRef.current;
    if (!canvas) {
      return;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return;
    }

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      canvas.width = rect.width * (window.devicePixelRatio || 1);
      canvas.height = rect.height * (window.devicePixelRatio || 1);
      ctx.setTransform(window.devicePixelRatio || 1, 0, 0, window.devicePixelRatio || 1, 0, 0);
    };

    resize();
    window.addEventListener("resize", resize);

    const draw = (time: number) => {
      const t = time / 1000;
      const delta = lastFrameRef.current ? (time - lastFrameRef.current) / 1000 : 0.016;
      lastFrameRef.current = time;
      const width = canvas.width / (window.devicePixelRatio || 1);
      const height = canvas.height / (window.devicePixelRatio || 1);
      ctx.clearRect(0, 0, width, height);

      const viability = telemetry?.bestViability ?? 0;
      const signalBoost = active ? 1 : 0.4;
      const signalIntensity = Math.min(1, 0.35 + viability / 140);

      const gradient = ctx.createLinearGradient(0, 0, width, height);
      gradient.addColorStop(0, "rgba(15, 109, 95, 0.12)");
      gradient.addColorStop(0.5, "rgba(15, 109, 95, 0.04)");
      gradient.addColorStop(1, "rgba(14, 27, 40, 0.18)");
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, width, height);

      const nodes = nodesRef.current;
      nodes.forEach((node) => {
        const wobble = Math.sin(t + node.seed) * (active ? 6 : 2);
        const x = node.x * width + wobble;
        const y = node.y * height + Math.cos(t + node.seed) * (active ? 4 : 1);

        nodes.forEach((other) => {
          if (node === other) {
            return;
          }
          const ox = other.x * width;
          const oy = other.y * height;
          const dist = Math.hypot(ox - x, oy - y);
          if (dist < 140) {
            ctx.strokeStyle = `rgba(15, 109, 95, ${0.2 - dist / 800})`;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.lineTo(ox, oy);
            ctx.stroke();
          }
        });

        ctx.fillStyle = "rgba(15, 109, 95, 0.85)";
        ctx.beginPath();
        ctx.arc(x, y, active ? 2.4 : 1.6, 0, Math.PI * 2);
        ctx.fill();
      });

      const particles = particlesRef.current;
      particles.forEach((particle) => {
        particle.x += particle.vx * delta * (active ? 48 : 18);
        particle.y += particle.vy * delta * (active ? 48 : 18);
        particle.life -= delta * 0.12;
        if (
          particle.x < -0.1 ||
          particle.x > 1.1 ||
          particle.y < -0.1 ||
          particle.y > 1.1 ||
          particle.life <= 0
        ) {
          particle.x = Math.random() * 1.2 - 0.1;
          particle.y = Math.random() * 1.2 - 0.1;
          particle.vx = (Math.random() - 0.5) * 0.14;
          particle.vy = (Math.random() - 0.5) * 0.14;
          particle.life = Math.random() * 0.8 + 0.2;
          particle.size = Math.random() * 2 + 0.6;
        }
        const px = particle.x * width;
        const py = particle.y * height;
        ctx.globalAlpha = 0.4 + particle.life * 0.6;
        ctx.fillStyle = `rgba(84, 164, 242, ${0.3 + signalIntensity * 0.5})`;
        ctx.beginPath();
        ctx.arc(px, py, particle.size, 0, Math.PI * 2);
        ctx.fill();
      });
      ctx.globalAlpha = 1;

      ctx.strokeStyle = "rgba(255, 255, 255, 0.3)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(width * 0.5, height * 0.5, 60 + Math.sin(t) * 6, 0, Math.PI * 2);
      ctx.stroke();

      if (active) {
        ctx.fillStyle = "rgba(15, 109, 95, 0.2)";
        ctx.beginPath();
        ctx.arc(width * 0.5, height * 0.5, 34 + Math.sin(t * 1.6) * 6, 0, Math.PI * 2);
        ctx.fill();
      }

      const waveBase = height * 0.78;
      const waveAmp = (10 + viability / 8) * signalBoost;
      ctx.strokeStyle = `rgba(84, 164, 242, ${0.15 + signalIntensity * 0.6})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let x = 0; x <= width; x += 8) {
        const y = waveBase + Math.sin(t * 2 + x * 0.02) * waveAmp;
        ctx.lineTo(x, y);
      }
      ctx.stroke();

      const bars = 28;
      const barWidth = width / bars;
      for (let i = 0; i < bars; i += 1) {
        const power =
          Math.abs(Math.sin(t * 2.4 + i * 0.6)) * (12 + viability / 8) * signalBoost;
        const bx = i * barWidth + barWidth * 0.2;
        const by = height - 24 - power;
        ctx.fillStyle = `rgba(73, 194, 207, ${0.25 + signalIntensity * 0.5})`;
        ctx.fillRect(bx, by, barWidth * 0.6, power);
      }

      frameRef.current = requestAnimationFrame(draw);
    };

    frameRef.current = requestAnimationFrame(draw);

    return () => {
      window.removeEventListener("resize", resize);
      if (frameRef.current) {
        cancelAnimationFrame(frameRef.current);
      }
    };
  }, [active]);

  useEffect(() => {
    if (!active) {
      return;
    }
    const id = window.setInterval(() => {
      setLabTick((prev) => prev + 1);
    }, 900);
    return () => window.clearInterval(id);
  }, [active]);

  useEffect(() => {
    const node = containerRef.current;
    if (!node) {
      return;
    }
    const handleMove = (event: PointerEvent) => {
      const rect = node.getBoundingClientRect();
      const x = (event.clientX - rect.left) / rect.width - 0.5;
      const y = (event.clientY - rect.top) / rect.height - 0.5;
      node.style.setProperty("--parallax-x", x.toFixed(3));
      node.style.setProperty("--parallax-y", y.toFixed(3));
    };
    const handleLeave = () => {
      node.style.setProperty("--parallax-x", "0");
      node.style.setProperty("--parallax-y", "0");
    };
    node.addEventListener("pointermove", handleMove);
    node.addEventListener("pointerleave", handleLeave);
    return () => {
      node.removeEventListener("pointermove", handleMove);
      node.removeEventListener("pointerleave", handleLeave);
    };
  }, []);

  useEffect(() => {
    const node = containerRef.current;
    if (!node) {
      return;
    }
    node.style.setProperty("--audio-level", "0");
    let cancelled = false;

    const cleanup = async () => {
      if (audioRef.current) {
        if (audioRef.current.raf) {
          cancelAnimationFrame(audioRef.current.raf);
        }
        audioRef.current.stream.getTracks().forEach((track) => track.stop());
        await audioRef.current.ctx.close();
        audioRef.current = null;
      }
      node.style.setProperty("--audio-level", "0");
    };

    if (!audioPulseEnabled) {
      void cleanup();
      return;
    }

    const start = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const AudioCtx =
          window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) {
          throw new Error("AudioContext unavailable");
        }
        const ctx = new AudioCtx();
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        const source = ctx.createMediaStreamSource(stream);
        source.connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);
        const tick = () => {
          if (cancelled) {
            return;
          }
          analyser.getByteFrequencyData(data);
          const avg = data.reduce((sum, value) => sum + value, 0) / data.length;
          const level = Math.min(1, avg / 255);
          node.style.setProperty("--audio-level", level.toFixed(3));
          audioRef.current!.raf = requestAnimationFrame(tick);
        };
        audioRef.current = {
          ctx,
          analyser,
          stream,
          raf: requestAnimationFrame(tick),
        };
        setAudioPulseError(null);
      } catch {
        setAudioPulseError("Microphone access blocked.");
        setAudioPulseEnabled(false);
      }
    };

    void start();

    return () => {
      cancelled = true;
      void cleanup();
    };
  }, [audioPulseEnabled]);

  const setCanvasRef = (node: HTMLCanvasElement | null) => {
    localRef.current = node;
    if (canvasRef) {
      canvasRef.current = node;
    }
  };

  const activeImage =
    images.find((item) => item.id === activeImageId) ?? images[0] ?? null;
  const bestViability = telemetry?.bestViability ?? null;
  const viabilityScore = bestViability ?? 55;
  const labTime = labTick / 2;
  const metricValue = (seed: number, min: number, max: number) => {
    const wave = (Math.sin(labTime + seed) + 1) / 2;
    const bias = 0.35 + (viabilityScore / 100) * 0.65;
    const normalized = clamp(wave * 0.55 + bias * 0.45, 0, 1);
    return Math.round(min + (max - min) * normalized);
  };
  const labMetrics = [
    { label: "Temp", unit: "C", value: metricValue(0.4, 60, 420) },
    { label: "Pressure", unit: "kPa", value: metricValue(1.1, 85, 420) },
    { label: "Field", unit: "T", value: metricValue(2.2, 0.3, 6.5) },
    { label: "Purity", unit: "%", value: metricValue(2.9, 65, 99) },
    { label: "Yield", unit: "%", value: metricValue(3.7, 35, 96) },
    { label: "Stability", unit: "%", value: metricValue(4.6, 40, 98) },
  ];
  const experimentLanes = [
    { label: "Mechanism", threshold: 1 },
    { label: "Materials", threshold: 2 },
    { label: "Manufacturing", threshold: 3 },
    { label: "Compliance", threshold: 4 },
    { label: "Cost", threshold: 5 },
    { label: "Validation", threshold: 6 },
  ];
  const attempts = telemetry?.attempts ?? 0;
  const trials = ["A-07", "B-11", "C-03", "D-14", "E-09", "F-06", "G-12", "H-04"];
  const trialOffset = labTick % trials.length;
  const trialStream = Array.from({ length: 4 }).map((_, index) => {
    const name = trials[(trialOffset + index) % trials.length];
    const score = metricValue(index * 0.9 + 1, 40, 98);
    const status = score >= 75 ? "pass" : score >= 55 ? "hold" : "fail";
    return { name, score, status };
  });
  const viabilityStyle = bestViability !== null
    ? ({ width: `${Math.min(100, Math.max(0, bestViability))}%` } as React.CSSProperties)
    : undefined;
  const focusText = telemetry?.focus?.toLowerCase() ?? "";
  const specimenStage = focusText.includes("material")
    ? "Materials sweep"
    : focusText.includes("manufact")
      ? "Manufacturing stress"
      : focusText.includes("compliance")
        ? "Compliance gating"
        : focusText.includes("cost")
          ? "Cost pressure"
          : focusText.includes("validation")
            ? "Validation run"
            : "Mechanism probe";
  const specimenHue = focusText.includes("material")
    ? 165
    : focusText.includes("manufact")
      ? 190
      : focusText.includes("compliance")
        ? 38
        : focusText.includes("cost")
          ? 24
          : focusText.includes("validation")
            ? 210
            : 180;
  const logFeed = logEntries.slice(-6);
  const containerStyle = {
    "--viability": (bestViability ?? 0) / 100,
    "--specimen-level": clamp(viabilityScore / 100, 0, 1).toFixed(2),
    "--specimen-hue": specimenHue,
    "--camera-zoom": cameraMode ? "1.03" : "1",
  } as React.CSSProperties;

  return (
    <div
      className={`sim-visual ${cinematicMode ? "sim-visual--cinematic" : ""} ${
        cameraMode ? "sim-visual--camera" : ""
      }`}
      ref={containerRef}
      style={containerStyle}
    >
      <div className="sim-visual__header">
        <div>
          <span className="sim-visual__kicker">Live simulation</span>
          <h3 title={active ? "Rendering feasibility map" : "Simulation idle"}>
            {active ? "Exploring scenarios" : "Scenarios not running"}
          </h3>
        </div>
        <div className="sim-visual__header-actions">
          <button
            type="button"
            className={`sim-visual__toggle ${audioPulseEnabled ? "is-active" : ""}`}
            onClick={() => setAudioPulseEnabled((prev) => !prev)}
          >
            Audio pulse
          </button>
          <button
            type="button"
            className={`sim-visual__toggle ${cinematicMode ? "is-active" : ""}`}
            onClick={() => setCinematicMode((prev) => !prev)}
          >
            Cinematic
          </button>
          <button
            type="button"
            className={`sim-visual__toggle ${cameraMode ? "is-active" : ""}`}
            onClick={() => setCameraMode((prev) => !prev)}
          >
            Lab camera
          </button>
          <span className={`sim-visual__status ${active ? "is-active" : ""}`}>
            {active ? "Live" : "Not running"}
          </span>
        </div>
      </div>
      <p className="sim-visual__now" role="status">
        {scenarioStatus(active, telemetry)}
      </p>
      {audioPulseError && <div className="sim-visual__note">{audioPulseError}</div>}
      <div className="sim-visual__telemetry">
          <div className="sim-visual__telemetry-card">
            <span title="Attempts">Tried</span>
            <strong>{telemetry?.attempts ?? 0}</strong>
          </div>
          <div className="sim-visual__telemetry-card">
            <span title="Best viability">Best score</span>
            <strong>{bestViability !== null ? `${bestViability}%` : "--"}</strong>
            <div className="sim-visual__telemetry-bar">
              <div className="sim-visual__telemetry-fill" style={viabilityStyle} />
            </div>
          </div>
          <div className="sim-visual__telemetry-card sim-visual__telemetry-card--wide">
            <span title="Current focus">Looking at</span>
            <strong>{plainFocus(telemetry?.focus) ?? "Waiting for the first scenario"}</strong>
          </div>
      </div>
      <Details className="sim-visual__readouts" label="Live readouts" hint="Gauges and lanes from the scenario run">
      <div className="sim-visual__telemetry">
          <div className="sim-visual__telemetry-card">
            <span>Signal</span>
            <strong>{active ? "LIVE" : "STANDBY"}</strong>
          </div>
          <div className="sim-visual__telemetry-card">
            <span>OpenAI</span>
            <strong className={`sim-visual__network sim-visual__network--${networkStatus}`}>
              {networkStatus.toUpperCase()}
            </strong>
          </div>
      </div>
      <div className="sim-visual__lab">
        <div className="sim-visual__lab-header">
          <span>Experiment console</span>
          <strong>{active ? "Active synthesis" : "Standby"}</strong>
        </div>
        <div className="sim-visual__lab-grid">
          <div className="sim-visual__lab-metrics">
            {labMetrics.map((metric) => {
              const normalized =
                metric.unit === "%"
                  ? metric.value / 100
                  : clamp(metric.value / (metric.label === "Temp" ? 420 : metric.label === "Pressure" ? 420 : 6.5), 0, 1);
              return (
                <div key={metric.label} className="sim-visual__metric">
                  <span>{metric.label}</span>
                  <strong>
                    {metric.value}
                    {metric.unit}
                  </strong>
                  <div className="sim-visual__metric-bar">
                    <div className="sim-visual__metric-fill" style={{ width: `${normalized * 100}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
          <div className="sim-visual__lab-rack">
            <span className="sim-visual__lab-title">Compound rack</span>
            <div className="sim-visual__rack-grid">
              {labMetrics.slice(0, 4).map((metric) => {
                const level =
                  metric.unit === "%"
                    ? metric.value / 100
                    : clamp(metric.value / (metric.label === "Temp" ? 420 : metric.label === "Pressure" ? 420 : 6.5), 0, 1);
                return (
                  <div
                    key={metric.label}
                    className="sim-visual__vial"
                    style={{ "--level": level.toFixed(2) } as React.CSSProperties}
                  >
                    <span>{metric.label}</span>
                    <em>{metric.value}{metric.unit}</em>
                  </div>
                );
              })}
            </div>
            <div className="sim-visual__trial-stream">
              {trialStream.map((trial) => (
                <div key={trial.name} className={`sim-visual__trial sim-visual__trial--${trial.status}`}>
                  <span>{trial.name}</span>
                  <strong>{trial.score}%</strong>
                </div>
              ))}
            </div>
          </div>
          <div className="sim-visual__lab-lanes">
            <span className="sim-visual__lab-title">Protocol lanes</span>
            {experimentLanes.map((lane) => {
              const status =
                attempts >= lane.threshold
                  ? viabilityScore >= 70
                    ? "pass"
                    : "active"
                  : "queued";
              return (
                <div key={lane.label} className={`sim-visual__lane sim-visual__lane--${status}`}>
                  <span>{lane.label}</span>
                  <strong>{status.toUpperCase()}</strong>
                </div>
              );
            })}
          </div>
        </div>
      </div>
      <div className="sim-visual__specimen">
        <div>
          <span>Specimen wave</span>
          <strong>{specimenStage}</strong>
        </div>
        <div className="sim-visual__specimen-wave">
          <span className="sim-visual__specimen-line" />
          <span className="sim-visual__specimen-line sim-visual__specimen-line--alt" />
          <span className="sim-visual__specimen-line sim-visual__specimen-line--pulse" />
        </div>
        <div className="sim-visual__specimen-meta">
          <span>Attempts {attempts}</span>
          <span>Viability {viabilityScore}%</span>
        </div>
      </div>
      <div className="sim-visual__hud-readout">
        <span>CORE STATUS {active ? "ACTIVE" : "IDLE"}</span>
        <span>NODE COUNT 28</span>
        <span>SCAN RATE {telemetry?.status ?? "—"}</span>
      </div>
      </Details>
      <Details className="sim-visual__log" label="Recent activity" hint="The last few log lines">
        {logFeed.length ? (
          <ul className="sim-visual__log-list">
            {logFeed.map((entry, index) => (
              <li key={`${index}-${entry.message}`}>{entry.message}</li>
            ))}
          </ul>
        ) : (
          <p className="sim-visual__log-empty">Nothing yet.</p>
        )}
      </Details>
      <div className="sim-visual__signal" aria-hidden="true">
        {Array.from({ length: 10 }).map((_, index) => (
          <span
            key={`signal-${index}`}
            className="sim-visual__signal-bar"
            style={{ animationDelay: `${index * 0.12}s` }}
          />
        ))}
      </div>
      <div className="sim-visual__canvas">
        <canvas ref={setCanvasRef} />
        <div className="sim-visual__sweep" aria-hidden="true" />
        <div className="sim-visual__orbital" aria-hidden="true" />
        <div className="sim-visual__ribbon" aria-hidden="true" />
        <div className="sim-visual__ribbon sim-visual__ribbon--secondary" aria-hidden="true" />
        <div className="sim-visual__frame" aria-hidden="true" />
        <div className="sim-visual__scanner" aria-hidden="true" />
        <div className="sim-visual__noise" aria-hidden="true" />
        <div className="sim-visual__glitch" aria-hidden="true" />
        <div className="sim-visual__blueprint" aria-hidden="true" />
        <div className="sim-visual__schematic" aria-hidden="true" />
        <div className="sim-visual__chromatic" aria-hidden="true" />
        <div className="sim-visual__pulse" aria-hidden="true" />
        <div className="sim-visual__haze" aria-hidden="true" />
        <div className="sim-visual__specimen-overlay" aria-hidden="true" />
        <div className="sim-visual__ticker" aria-hidden="true">
          {cameraMode ? "LAB CAMERA" : "LIVE SCENARIO VIEW • REAL-WORLD LIMITS • TRYING VARIATIONS"}
        </div>
        {cameraMode && (
          <div className="sim-visual__camera" aria-hidden="true">
            <span>CAM 07</span>
            <strong>MAGNIFICATION x{viabilityScore >= 70 ? "1.4" : "1.2"}</strong>
          </div>
        )}
      </div>
      <div className="sim-visual__media">
        <div className="sim-visual__media-header">
          <span title="Concept render">Concept image</span>
          <span className="sim-visual__tag">
            {imageLoading ? "Generating" : activeImage ? "Ready" : "Waiting"}
          </span>
        </div>
        <div className="sim-visual__media-body">
          {activeImage ? (
            <img src={activeImage.src} alt={activeImage.label ?? "Concept render"} />
          ) : (
            <div className="sim-visual__placeholder">
              {imageLoading ? (
                <InfinityLoader label="Making the image" />
              ) : (
                <span>No image yet</span>
              )}
            </div>
          )}
        </div>
        {images.length > 1 && (
          <div className="sim-visual__strip">
            {images.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`sim-visual__thumb ${
                  item.id === activeImage?.id ? "is-active" : ""
                }`}
                onClick={() => onSelectImage?.(item.id)}
              >
                <img src={item.src} alt={item.label} />
              </button>
            ))}
          </div>
        )}
      </div>
      <div
        className="sim-visual__footer"
        title={active ? "AI is generating a synthetic simulation snapshot." : "Simulation will resume on the next analysis run."}
      >
        {active
          ? "This picture is an illustration; the scenario results go into the report."
          : "Scenarios show here while a run is in progress."}
      </div>
    </div>
  );
};
