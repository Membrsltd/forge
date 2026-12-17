// What the report says when an export cannot be made.

/**
 * A bundle holds PDFs, and only the desktop app has a PDF engine. Said on
 * the Exports tab and after a failed bundle in the browser. The browser
 * adapter's own error asks the user to open the full report, which is where
 * they already are.
 */
export const BROWSER_BUNDLE_MESSAGE =
  "Bundles hold PDFs, which only the desktop app can make. In the browser, use Print / Save as PDF or Data (JSON) at the top of the report.";

export const bundleFailureMessage = (error: unknown, web: boolean): string => {
  if (web) return BROWSER_BUNDLE_MESSAGE;
  return error instanceof Error ? error.message : "Unable to export bundle.";
};
