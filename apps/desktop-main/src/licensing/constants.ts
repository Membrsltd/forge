// Free-tier and purchase settings. This is the one place to change them.

/** Completed real (non-mock) AI analyses allowed without a licence. Demo mode is never limited. */
export const FREE_ANALYSIS_LIMIT = 3;

/**
 * OWNER: set this to your store / checkout URL (e.g. "https://yourstore.example/feasibilityai").
 * While it is an empty string the UI hides the "buy a licence" button.
 */
export const PURCHASE_URL = "";

/** Error messages that mean "a licence is needed" start with this exact token. */
export const LICENSE_REQUIRED_TOKEN = "LICENSE_REQUIRED:";
