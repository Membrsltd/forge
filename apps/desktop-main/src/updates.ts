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
  if (typeof raw !== "string") return null;
  // SR-75: the owner and repository become a path on api.github.com, so only a
  // plain github.com repository address is read. Whitespace, "%" escapes and
  // backslashes are refused outright, and so is any "." or ".." path segment,
  // because URL parsing (and fetch) would resolve it away into another path.
  if (/[\s%\\]/.test(raw)) return null;
  // npm's forms: "git+https://…", "git+ssh://…", and the scp form "git@github.com:owner/repo".
  const normalised = raw.replace(/^git\+/i, "").replace(/^git@github\.com:(?!\/)/i, "ssh://git@github.com/");
  const beforeFragment = normalised.split("#")[0];
  const pathText = beforeFragment.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*/i, "");
  if (pathText.split("/").some((segment) => segment === "." || segment === "..")) return null;
  let url: URL;
  try {
    url = new URL(normalised);
  } catch {
    return null;
  }
  const userAllowed =
    url.protocol === "ssh:" ? (url.username === "" || url.username === "git") && url.password === "" : !url.username && !url.password;
  if (!["https:", "ssh:", "git:"].includes(url.protocol) || url.hostname !== "github.com" || url.port !== "" || !userAllowed) {
    return null;
  }
  if (url.search) return null;
  const match = /^\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(url.pathname);
  if (!match) return null;
  const [, owner, repo] = match;
  // The template placeholder means the owner has not published yet.
  if (/^YOUR_/i.test(owner)) return null;
  for (const name of [owner, repo]) {
    if (!GITHUB_NAME.test(name) || name === "." || name === "..") return null;
  }
  return { owner, repo };
};

/** A GitHub owner or repository name. */
const GITHUB_NAME = /^[A-Za-z0-9_.-]{1,100}$/;
/** The only host the feed may come from, over https (SR-67). */
const FEED_HOST = "api.github.com";
/** api.github.com redirects a renamed or moved repository once; more than this is refused. */
const MAX_REDIRECTS = 3;
/** A release tag as the release workflow makes it: "v" and the package.json version (SR-69). */
const RELEASE_TAG = /^v?(\d{1,9})\.(\d{1,9})\.(\d{1,9})$/;

const isFeedAddress = (address: string) => {
  try {
    const url = new URL(address);
    return url.protocol === "https:" && url.hostname === FEED_HOST && url.port === "" && !url.username && !url.password;
  } catch {
    return false;
  }
};

/**
 * True when `htmlUrl` is this repository's page for exactly this tag (SR-68).
 * Owner and repository are compared without case, as GitHub does.
 */
const isReleasePage = (htmlUrl: unknown, repo: { owner: string; repo: string }, tag: string) => {
  if (typeof htmlUrl !== "string") return false;
  let url: URL;
  try {
    url = new URL(htmlUrl);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.hostname !== "github.com" || url.port || url.username || url.password) return false;
  if (url.search || url.hash) return false;
  // The raw text, not url.pathname: the URL parser has already applied any "..".
  const path = htmlUrl.slice("https://github.com".length);
  const parts = path.split("/");
  return (
    parts.length === 6 &&
    parts[0] === "" &&
    parts[1].toLowerCase() === repo.owner.toLowerCase() &&
    parts[2].toLowerCase() === repo.repo.toLowerCase() &&
    parts[3] === "releases" &&
    parts[4] === "tag" &&
    parts[5] === tag
  );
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
    const fetchImpl = input.fetchImpl ?? fetch;
    const signal = AbortSignal.timeout(input.timeoutMs ?? 6000);
    // Redirects are followed by hand, and only while they stay on
    // https://api.github.com: a feed served from anywhere else is not believed (SR-67).
    let address = `https://${FEED_HOST}/repos/${repo.owner}/${repo.repo}/releases/latest`;
    let response: Response;
    for (let hops = 0; ; hops += 1) {
      response = await fetchImpl(address, {
        headers: { Accept: "application/vnd.github+json", "User-Agent": "Forge-update-check" },
        redirect: "manual",
        signal,
      });
      const status = response.status;
      if (typeof status !== "number" || status < 300 || status >= 400) break;
      const location = response.headers?.get("location");
      if (!location || hops >= MAX_REDIRECTS) return { status: "error", current };
      const next = new URL(location, address).toString();
      if (!isFeedAddress(next)) return { status: "error", current };
      address = next;
    }
    // Should a fetch follow redirects anyway, the answer must still be from the feed host.
    if (response.redirected && response.url && !isFeedAddress(response.url)) return { status: "error", current };
    if (!response.ok) return { status: "error", current };
    const release = (await response.json()) as { tag_name?: unknown; html_url?: unknown } | null;
    const tag = release?.tag_name;
    // A plain release number only: no markup, extra lines, paths or huge text (SR-69).
    if (typeof tag !== "string" || !RELEASE_TAG.test(tag)) return { status: "error", current };
    const latest = tag.replace(/^v/i, "");
    // The link is this repository's page for this tag, built here, never the
    // feed's text: another repository, a download or another tag is not shown (SR-68).
    if (isNewerVersion(latest, current) && isReleasePage(release?.html_url, repo, tag)) {
      return {
        status: "available",
        current,
        latest,
        url: `https://github.com/${repo.owner}/${repo.repo}/releases/tag/${tag}`,
      };
    }
    return { status: "current", current, latest };
  } catch {
    return { status: "error", current };
  }
};
