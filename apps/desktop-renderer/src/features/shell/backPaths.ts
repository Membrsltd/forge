// Where each back link goes, and what it says. Every page's back link names
// the page it returns to, so the user knows before they click.

export type PageView = "home" | "brief" | "details" | "workshop" | "simlab" | "progress" | "report" | "settings" | "setup";

const LABELS: Record<PageView, string> = {
  home: "All ideas",
  brief: "Back to idea brief",
  details: "Back to result",
  workshop: "Back to workshop",
  simlab: "Back to the Simulator Lab",
  progress: "Back to the check",
  report: "Back to full report",
  settings: "Back to settings",
  setup: "Back to setup",
};

export const backLabel = (to: PageView): string => LABELS[to];

/** An idea's own page: its result once it has one, otherwise its brief. */
export const projectBackTarget = (hasResult: boolean): PageView => (hasResult ? "details" : "brief");
