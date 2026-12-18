// Saving a file the renderer built itself (a run log, the result as data).
// The file goes through the browser's own download: the browser version
// puts it in the Downloads folder; the desktop app asks where to save it.

/** The message after a download: where the file went, in plain words. */
export const savedMessage = (filename: string, web: boolean): string =>
  web
    ? `Saved ${filename} to your browser's Downloads folder.`
    : `Choose where to save ${filename} in the window that opens.`;

/** Hands a file to the browser's download. */
export const downloadText = (filename: string, data: string, mimeType: string) => {
  const blob = new Blob([data], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
};
