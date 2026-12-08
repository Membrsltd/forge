export type LicenseStatus = {
  tier: "free" | "personal" | "pro";
  valid: boolean;
  name: string | null;
  email: string | null;
  issuedAt: string | null;
  updatesUntil: string | null;
  freeAnalysesUsed: number;
  freeAnalysesLimit: number;
  canAnalyze: boolean;
  purchaseUrl: string;
};

type LicenseApi = {
  getLicense?: () => Promise<LicenseStatus>;
  activateLicense?: (key: string) => Promise<LicenseStatus>;
  removeLicense?: () => Promise<LicenseStatus>;
  openExternal?: (url: string) => Promise<unknown>;
};

export const licenseApi = () => (window.feasibility ?? {}) as unknown as LicenseApi;

export const LICENSE_REQUIRED_PREFIX = "LICENSE_REQUIRED:";

export const isLicenseRequiredError = (message: string | null | undefined) =>
  Boolean(message && message.includes(LICENSE_REQUIRED_PREFIX));

export const stripLicensePrefix = (message: string) => {
  const index = message.indexOf(LICENSE_REQUIRED_PREFIX);
  return index === -1 ? message : message.slice(index + LICENSE_REQUIRED_PREFIX.length).trim();
};

export const tierLabel = (tier: LicenseStatus["tier"]) =>
  tier === "pro" ? "Pro" : tier === "personal" ? "Personal" : "Free";

export const freeAnalysesLeft = (status: LicenseStatus) =>
  Math.max(0, status.freeAnalysesLimit - status.freeAnalysesUsed);
