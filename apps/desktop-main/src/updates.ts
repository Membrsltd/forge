// A light "is there a newer version?" check against the project's GitHub
// releases. It sends no user data: one anonymous GET, and only when enabled.
// Installing stays manual, so it works for unsigned builds on every platform.

export type UpdateInfo =
  | { status: "disabled" | "unconfigured" | "error"; current: string }
  | { status: "current"; current: string; latest: string }
  | { status: "available"; current: string; latest: string; url: string };

type Manifest = { version?: string; repository?: { url?: string } | string };

export const parseGithubRepo = (manifest: Manifest): { owner: string; repo: string } | null => {
  const raw = typeof manifest.repository === "string" ? manifest.repository : manifest.repository?.url;
  const match = /github\.com[/:]([^/\s]+)\/([^/\s#]+?)(?:\.git)?(?:[#/].*)?$/.exec(raw ?? "");
  if (!match) return null;
  const [, owner, repo] = match;
  // The template placeholder means the owner has not published yet.
  if (/^YOUR_/i.test(owner)) return null;
  return { owner, repo };
};

const parts = (version: string) =>
  version
    .trim()
    .replace(/^v/i, "")
    .split("-")[0]
    .split(".")
    .map((part) => Number.parseInt(part, 10) || 0);

/** True when `candidate` is a higher release number than `current`. */
export const isNewerVersion = (candidate: string, current: string): boolean => {
  const a = parts(candidate);
  const b = parts(current);
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const left = a[index] ?? 0;
    const right = b[index] ?? 0;
    if (left !== right) return left > right;
  }
  return false;
};

export const checkForUpdate = async (input: {
  manifest: Manifest;
  enabled: boolean;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<UpdateInfo> => {
  const current = input.manifest.version ?? "0.0.0";
  if (!input.enabled) return { status: "disabled", current };
  const repo = parseGithubRepo(input.manifest);
  if (!repo) return { status: "unconfigured", current };
  try {
    const response = await (input.fetchImpl ?? fetch)(
      `https://api.github.com/repos/${repo.owner}/${repo.repo}/releases/latest`,
      {
        headers: { Accept: "application/vnd.github+json", "User-Agent": "FeasibilityAI-update-check" },
        signal: AbortSignal.timeout(input.timeoutMs ?? 6000),
      }
    );
    if (!response.ok) return { status: "error", current };
    const release = (await response.json()) as { tag_name?: string; html_url?: string };
    const latest = (release.tag_name ?? "").replace(/^v/i, "");
    if (!latest) return { status: "error", current };
    if (isNewerVersion(latest, current) && release.html_url?.startsWith("https://github.com/")) {
      return { status: "available", current, latest, url: release.html_url };
    }
    return { status: "current", current, latest };
  } catch {
    return { status: "error", current };
  }
};
