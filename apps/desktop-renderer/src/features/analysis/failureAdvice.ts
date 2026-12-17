// What to do after a failed run, in plain words. The technical reading of
// the error goes in a tooltip; the raw error itself stays under "Technical
// detail".

export type FailureAdvice = { text: string; term: string };

export const explainFailure = (message: string | null): FailureAdvice => {
  const text = (message ?? "").toLowerCase();
  if (/401|unauthori|invalid api key|incorrect api key|authentication/.test(text)) {
    return {
      text: "The AI service turned down your sign-in or key. Check the connection in Settings, then try again.",
      term: "Authentication failed: the AI provider rejected the sign-in or API key (HTTP 401).",
    };
  }
  if (/429|rate limit|quota|insufficient|billing|credit/.test(text)) {
    return {
      text: "The AI service says your usage limit or credit has run out. Check your plan, then try again.",
      term: "Rate limit or quota reached at the AI provider (HTTP 429).",
    };
  }
  if (/econnrefused|enotfound|network|fetch failed|timed? ?out|socket|offline/.test(text)) {
    return {
      text: "The AI could not be reached. Check your internet connection (or that your local AI is running), then try again.",
      term: "Network error reaching the AI provider (connection refused, DNS failure or timeout).",
    };
  }
  if (/did not return a usable/.test(text)) {
    return {
      text: "The AI answered, but not in a form the app could use, so no verdict was produced. This is more common with small local models. Try again, or connect a stronger model. This run was not counted against your free analyses.",
      term: "The model's response did not match the expected schema.",
    };
  }
  if (/codex/.test(text) && /not (installed|found|signed|logged)/.test(text)) {
    return {
      text: "The ChatGPT connection is not ready. Open Settings and sign in again.",
      term: "Codex CLI not installed or not signed in.",
    };
  }
  return {
    text: "Something went wrong part-way through. Your idea is safe — try again, and if it keeps failing check the AI connection in Settings.",
    term: "Unexpected pipeline error; the exact error is under Technical detail.",
  };
};
