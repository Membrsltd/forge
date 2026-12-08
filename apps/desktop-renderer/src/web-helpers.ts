// Cross-runtime helpers used by both Electron and browser builds.

export const isWebMode = () =>
  typeof window !== "undefined" && (window as any).feasibility?.__webMode === true;

export const mediaUrl = (filePath: string) => {
  const normalized = filePath.replace(/\\\\/g, "/");
  if (isWebMode()) {
    return `/media-abs?path=${encodeURIComponent(normalized)}`;
  }
  return `feasibility-media://${encodeURI(normalized)}`;
};
