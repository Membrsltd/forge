import { parseIdea } from "../idea-wizard/parseIdea";
import { DraftState } from "../idea-wizard/types";

export type DemoProject = {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  draftUpdatedAt: string | null;
  lastRunAt: string | null;
};

export const demoDraft: DraftState = {
  title: "Solar-powered cold-chain monitor",
  summary:
    "A reusable sensor puck that tracks temperature excursions in medicine shipments and alerts small clinics before stock becomes unsafe.",
  description:
    "The puck combines a low-power temperature sensor, cellular or LoRa connectivity, a small solar-assisted battery, and a tamper-resistant enclosure. It records conditions throughout transport and storage, then sends alerts and a simple audit trail to clinic staff.",
  constraints:
    "Target hardware cost below GBP 45, five-year enclosure life, seven days of battery autonomy without sunlight, IP65 protection, and operation from -10 C to 55 C.",
  assumptions:
    "Clinics have intermittent mobile coverage, users need a low-training workflow, and early pilots can use off-the-shelf certified radio modules. Battery life and connectivity cost remain the largest unknowns.",
  targetUsers:
    "Independent clinics, vaccine programmes, rural pharmacies, and logistics teams moving temperature-sensitive medicines.",
  environment:
    "Delivery vehicles, small clinic refrigerators, humid tropical climates, intermittent power, vibration, dust, and unreliable network access.",
};

export const createDemoProject = async (): Promise<DemoProject> => {
  const api = window.feasibility;
  if (!api?.createProject || !api.saveDraft) {
    throw new Error("Project tools are unavailable.");
  }

  const created = await api.createProject("Solar cold-chain monitor demo");

  try {
    await api.saveDraft(created.id, demoDraft);
    if (api.saveParsedIdea) {
      await api.saveParsedIdea(created.id, parseIdea(demoDraft));
    }

    if (api.listProjects) {
      const projects = await api.listProjects();
      const refreshed = projects.find((project) => project.id === created.id);
      if (refreshed) {
        return refreshed;
      }
    }

    return {
      ...created,
      draftUpdatedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  } catch (error) {
    await api.deleteProject?.(created.id).catch(() => undefined);
    throw error;
  }
};
