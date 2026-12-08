// The research notice is acknowledged once per device, then recorded against
// each project automatically so nobody hits a dead end when starting a run.

const ACK_KEY = "feasibilityai.disclaimerAck.v1";

export const DISCLAIMER_TEXT =
  "FeasibilityAI gives decision support based on AI analysis and the sources it can find. It is not legal, patent, safety, medical or engineering certification advice. Check important findings with a qualified professional before you spend money or file anything.";

export const hasAcknowledgedDisclaimer = () => {
  try {
    return window.localStorage.getItem(ACK_KEY) !== null;
  } catch {
    return false;
  }
};

export const rememberDisclaimer = () => {
  try {
    window.localStorage.setItem(ACK_KEY, new Date().toISOString());
  } catch {
    // Storage can be unavailable; the per-project record below still applies.
  }
};

/** True when this project can start an analysis without asking again. */
export const ensureProjectDisclaimer = async (projectId: string) => {
  const api = window.feasibility;
  if (!api?.getProjectSettings || !api.acceptDisclaimer) {
    return hasAcknowledgedDisclaimer();
  }
  const settings = await api.getProjectSettings(projectId);
  if (settings?.disclaimerAcceptedAt) {
    return true;
  }
  if (!hasAcknowledgedDisclaimer()) {
    return false;
  }
  await api.acceptDisclaimer(projectId);
  return true;
};

export const acceptDisclaimerFor = async (projectId: string) => {
  rememberDisclaimer();
  await window.feasibility?.acceptDisclaimer?.(projectId);
};
