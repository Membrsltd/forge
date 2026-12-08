import React, { useMemo } from "react";
import "./fui-overlay.css";

type FuiOverlayProps = {
  active: boolean;
};

const labels = [
  "NODE 07",
  "SECTOR B",
  "LAYER 4",
  "TRACE A2",
  "GRID SYNC",
  "PHASE 12",
  "VEC 0.81",
  "PORT 3",
];

const getSeed = () => {
  const key = "feasibilityai.fuiSeed";
  let seed = window.localStorage.getItem(key);
  if (!seed) {
    seed = Math.random().toString(36).slice(2, 10);
    window.localStorage.setItem(key, seed);
  }
  return seed;
};

const hashSeed = (seed: string) => {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
};

const mulberry32 = (seed: number) => {
  return () => {
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

export const FuiOverlay = ({ active }: FuiOverlayProps) => {
  const layout = useMemo(() => {
    if (!active) {
      return { chips: [], rings: [] };
    }
    const seed = getSeed();
    const rng = mulberry32(hashSeed(seed));
    const chips = Array.from({ length: 6 }).map((_, index) => ({
      id: `${seed}-chip-${index}`,
      x: Math.round(rng() * 80 + 10),
      y: Math.round(rng() * 70 + 12),
      label: labels[index % labels.length],
    }));
    const rings = Array.from({ length: 3 }).map((_, index) => ({
      id: `${seed}-ring-${index}`,
      x: Math.round(rng() * 70 + 15),
      y: Math.round(rng() * 60 + 20),
      size: Math.round(rng() * 120 + 120),
    }));
    return { chips, rings };
  }, [active]);

  if (!active) {
    return null;
  }

  return (
    <div className="fui-overlay" aria-hidden="true">
      <div className="fui-overlay__grid" />
      <div className="fui-overlay__noise" />
      <div className="fui-overlay__beam" />
      {layout.rings.map((ring) => (
        <div
          key={ring.id}
          className="fui-overlay__ring"
          style={{
            left: `${ring.x}%`,
            top: `${ring.y}%`,
            width: `${ring.size}px`,
            height: `${ring.size}px`,
          }}
        />
      ))}
      {layout.chips.map((chip) => (
        <div
          key={chip.id}
          className="fui-overlay__chip"
          style={{ left: `${chip.x}%`, top: `${chip.y}%` }}
        >
          <span>{chip.label}</span>
          <div className="fui-overlay__pulse" />
        </div>
      ))}
      <div className="fui-overlay__glyphs">
        {Array.from({ length: 12 }).map((_, index) => (
          <span key={`glyph-${index}`} />
        ))}
      </div>
    </div>
  );
};
