import React from "react";
import "./infinity-loader.css";

type InfinityLoaderProps = {
  label?: string;
};

export const InfinityLoader = ({ label }: InfinityLoaderProps) => {
  return (
    <div className="infinity">
      <svg viewBox="0 0 120 40" role="img" aria-label={label ?? "Loading"}>
        <path
          d="M5,20 C20,5 40,5 55,20 C70,35 90,35 105,20 C120,5 140,5 155,20"
          fill="none"
          stroke="rgba(57, 214, 194, 0.35)"
          strokeWidth="6"
          strokeLinecap="round"
        />
        <path
          className="infinity__pulse"
          d="M5,20 C20,5 40,5 55,20 C70,35 90,35 105,20 C120,5 140,5 155,20"
          fill="none"
          stroke="url(#infinityGradient)"
          strokeWidth="6"
          strokeLinecap="round"
        />
        <defs>
          <linearGradient id="infinityGradient" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#39d6c2" />
            <stop offset="50%" stopColor="#5ddcff" />
            <stop offset="100%" stopColor="#39d6c2" />
          </linearGradient>
        </defs>
      </svg>
      {label && <span>{label}</span>}
    </div>
  );
};
