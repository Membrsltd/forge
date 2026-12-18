/**
 * The report shapes the exporters read, declared here so the export modules
 * stay free of db.ts (and its Node/SQLite imports) and can also be bundled into
 * the browser build. db.ts's CadSummary and SimulationSummary["materials"]
 * are assignable to these; ipc.ts passes them straight through.
 */
export type CadDimensions = { width: number; height: number; depth: number; unit: string };

export type CadSummary = {
  summary?: string;
  outputs?: string[];
  primitive?: "box" | "cylinder" | "sphere" | "plate";
  dimensions?: CadDimensions;
  engine?: string;
  engineLabel?: string;
  notes?: string[];
};

export type Material = {
  item: string;
  quantity: string;
  notes?: string;
  criticality?: "low" | "medium" | "high";
};
