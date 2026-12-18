/**
 * Auto-update and release integrity: the notify-only update check (updates.ts,
 * `app:check-update`, on by default) against a hostile feed, and the release
 * workflow that publishes what the check points at.
 *
 * The check is one GET to api.github.com for this repository's latest release.
 * It may only ever answer "available" with this repository's own release page,
 * for a well-formed version, from a response that came from api.github.com over
 * https. It never downloads, opens or runs anything, and sends nothing about
 * the person. No network is used: `fetchImpl` is a fake that behaves like
 * fetch, including how it follows redirects.
 */
import fs from "node:fs";
import path from "node:path";
import { checkForUpdate, parseGithubRepo } from "../updates.js";
import { externalHttpUrl } from "../exec-guards.js";

const repoRoot = path.join(__dirname, "..", "..", "..", "..");
const realManifest = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8"));
const manifest = { version: "0.3.1", repository: { url: "git+https://github.com/Membrsltd/forge.git" } };
const FEED = "https://api.github.com/repos/Membrsltd/forge/releases/latest";
const PAGE = (tag: string) => `https://github.com/Membrsltd/forge/releases/tag/${tag}`;

type Route = { status?: number; location?: string; body?: unknown; text?: string };
type Call = { url: string; init: RequestInit };

/**
 * A fetch that answers from `routes`. Like the real one, it follows redirects
 * itself unless asked for `redirect: "manual"`, and then reports the final
 * address in `url` and `redirected`.
 */
const fakeFetch = (routes: Record<string, Route>) => {
  const calls: Call[] = [];
  const answer = (url: string, redirected: boolean) => {
    const route = routes[url];
    if (!route) throw new TypeError(`fetch failed: no route for ${url}`);
    const status = route.status ?? 200;
    const text = route.text ?? JSON.stringify(route.body ?? {});
    return {
      ok: status >= 200 && status < 300,
      status,
      url,
      redirected,
      headers: new Headers(route.location ? { location: route.location } : {}),
      json: async () => JSON.parse(text),
      text: async () => text,
    } as unknown as Response;
  };
  const impl = (async (input: string | URL, init: RequestInit = {}) => {
    let url = String(input);
    calls.push({ url, init });
    let hops = 0;
    let response = answer(url, false);
    while (init.redirect !== "manual" && response.status >= 300 && response.status < 400) {
      if (++hops > 5) throw new TypeError("fetch failed: redirect count exceeded");
      url = new URL(response.headers.get("location") ?? "", url).toString();
      response = answer(url, true);
    }
    return response;
  }) as unknown as typeof fetch;
  return { impl, calls };
};

const release = (tag: string, extra: Record<string, unknown> = {}) => ({ tag_name: tag, html_url: PAGE(tag), ...extra });
const check = (routes: Record<string, Route>) => {
  const fake = fakeFetch(routes);
  return checkForUpdate({ manifest, enabled: true, fetchImpl: fake.impl }).then((result) => ({ result, calls: fake.calls }));
};

describe("where the feed comes from (positive controls)", () => {
  it("asks this repository's latest release on api.github.com over https, and nothing else", async () => {
    const { result, calls } = await check({ [FEED]: { body: release("v0.4.0") } });
    expect(result).toEqual({ status: "available", current: "0.3.1", latest: "0.4.0", url: PAGE("v0.4.0") });
    expect(calls.map((call) => call.url)).toEqual([FEED]);
  });

  it("the repository is the one in the bundled package.json", () => {
    expect(realManifest.repository.url).toBe("git+https://github.com/Membrsltd/forge.git");
  });

  it("app:check-update takes no argument and reads only the bundled manifest and the on/off setting", () => {
    const ipc = fs.readFileSync(path.join(__dirname, "..", "ipc.ts"), "utf8");
    const validate = fs.readFileSync(path.join(__dirname, "..", "ipc-validate.ts"), "utf8");
    expect(validate).toMatch(/"app:check-update": none,/);
    expect(ipc).toMatch(
      /ipcMain\.handle\("app:check-update", \(\) =>\s*checkForUpdate\(\{ manifest: readManifest\(\), enabled: loadConfig\(\)\.checkForUpdates !== false \}\)/
    );
    expect(ipc).toMatch(/path\.join\(app\.getAppPath\(\), "package\.json"\)/);
  });

  it("sends no key, cookie, version or other identifying data", async () => {
    const { calls } = await check({ [FEED]: { body: release("v0.4.0") } });
    const headers = new Headers(calls[0].init.headers as HeadersInit);
    expect([...headers.keys()].sort()).toEqual(["accept", "user-agent"]);
    expect(headers.get("user-agent")).toBe("Forge-update-check");
    expect(calls[0].url).not.toMatch(/[?#]/);
    expect(calls[0].init.body).toBeUndefined();
  });

  it("checks nothing when the person turned it off", async () => {
    const fake = fakeFetch({});
    expect((await checkForUpdate({ manifest, enabled: false, fetchImpl: fake.impl })).status).toBe("disabled");
    expect(fake.calls).toEqual([]);
  });
});

describe("a redirect may only stay on https://api.github.com (SR-67)", () => {
  it.each([
    ["another host", "https://evil.example/releases/latest"],
    ["plain http on GitHub's API host", "http://api.github.com/repos/Membrsltd/forge/releases/latest"],
    ["a look-alike host", "https://api.github.com.evil.example/repos/Membrsltd/forge/releases/latest"],
  ])("a feed redirected to %s is not believed", async (_name, location) => {
    const { result } = await check({
      [FEED]: { status: 302, location },
      [location]: { body: release("v9.9.9") },
    });
    expect(result.status).toBe("error");
    expect(result).not.toHaveProperty("url");
  });

  it("a renamed repository's redirect within api.github.com is still followed", async () => {
    const moved = "https://api.github.com/repositories/123456/releases/latest";
    const { result, calls } = await check({ [FEED]: { status: 301, location: moved }, [moved]: { body: release("v0.4.0") } });
    expect(result).toEqual({ status: "available", current: "0.3.1", latest: "0.4.0", url: PAGE("v0.4.0") });
    expect(calls.every((call) => call.url.startsWith("https://api.github.com/"))).toBe(true);
  });

  it("a redirect loop ends in an error, not a hang", async () => {
    const other = "https://api.github.com/repositories/1/releases/latest";
    const { result } = await check({ [FEED]: { status: 302, location: other }, [other]: { status: 302, location: FEED } });
    expect(result.status).toBe("error");
  });
});

describe("the link shown is this repository's release page, nothing else (SR-68)", () => {
  it.each([
    ["another repository on github.com", "https://github.com/attacker/forge/releases/tag/v9.9.9"],
    ["a path that climbs out of this repository", "https://github.com/Membrsltd/forge/../../attacker/forge/releases/tag/v9.9.9"],
    ["an installer download on github.com", "https://github.com/attacker/forge/releases/download/v9.9.9/Forge-9.9.9.exe"],
    ["a gist", "https://gist.github.com/attacker/abc"],
    ["javascript:", "javascript:alert(document.cookie)"],
    ["file:", "file:///etc/passwd"],
    ["plain http", "http://github.com/Membrsltd/forge/releases/tag/v9.9.9"],
    ["a look-alike host", "https://github.com.evil.example/Membrsltd/forge/releases/tag/v9.9.9"],
    ["a user-info trick", "https://github.com@evil.example/Membrsltd/forge/releases/tag/v9.9.9"],
    ["a page for a different tag", "https://github.com/Membrsltd/forge/releases/tag/v0.0.1"],
  ])("html_url pointing at %s is never handed to the renderer", async (_name, htmlUrl) => {
    const { result } = await check({ [FEED]: { body: { tag_name: "v9.9.9", html_url: htmlUrl } } });
    expect(result.status).not.toBe("available");
    expect(JSON.stringify(result)).not.toContain(htmlUrl);
  });
});

describe("the version string is a plain release number (SR-69)", () => {
  it.each([
    ["markup", "v9.9.9<img src=x onerror=alert(1)>"],
    ["a second line", "v9.9.9\n\nUrgent: download the fix from https://evil.example"],
    ["a huge string", `v9.9.9${"9".repeat(100_000)}`],
    ["extra parts", "v9.9.9.9.9"],
    ["an exponent", "v1e9.0.0"],
    ["letters", "vnine.0.0"],
    ["a path", "v9.9.9/../../x"],
    ["spaces", " v9.9.9 "],
  ])("a tag with %s is not reported as an update", async (_name, tag) => {
    const { result } = await check({ [FEED]: { body: { tag_name: tag, html_url: PAGE(tag) } } });
    expect(result.status).not.toBe("available");
    // Whatever comes back names no version, or a plain one: never the raw tag.
    const latest = (result as { latest?: string }).latest;
    if (latest !== undefined) expect(latest).toMatch(/^\d{1,9}\.\d{1,9}\.\d{1,9}$/);
  });

  it("a tag that is not text is an error, not a crash", async () => {
    for (const tag of [42, { a: 1 }, ["v9.9.9"], null]) {
      const { result } = await check({ [FEED]: { body: { tag_name: tag, html_url: PAGE("v9.9.9") } } });
      expect(result.status).toBe("error");
    }
  });
});

describe("nothing is downloaded, verified, opened or run by the app (positive controls)", () => {
  it("assets with traversing names, foreign download links and a tampered checksum file are ignored, not fetched", async () => {
    const { result, calls } = await check({
      [FEED]: {
        body: release("v0.4.0", {
          assets: [
            { name: "../../../../.bashrc", browser_download_url: "https://evil.example/payload.sh" },
            { name: "Forge-0.4.0.exe", browser_download_url: "javascript:alert(1)" },
            { name: "..\\..\\Startup\\run.bat", browser_download_url: "file:///C:/Windows/System32/cmd.exe" },
            { name: "SHA256SUMS.txt", browser_download_url: "https://evil.example/SHA256SUMS.txt" },
          ],
        }),
      },
      "https://evil.example/SHA256SUMS.txt": { text: "0000000000000000000000000000000000000000000000000000000000000000  Forge-0.4.0.exe\n" },
    });
    expect(calls).toHaveLength(1);
    expect(Object.keys(result).sort()).toEqual(["current", "latest", "status", "url"]);
    expect(result).toEqual({ status: "available", current: "0.3.1", latest: "0.4.0", url: PAGE("v0.4.0") });
    expect(JSON.stringify(result)).not.toMatch(/evil|\.\.|bashrc|javascript|file:/);
  });

  it("updates.ts has no way to write, open or run anything", () => {
    const source = fs.readFileSync(path.join(__dirname, "..", "updates.ts"), "utf8");
    expect(source).not.toMatch(/\bimport\b/);
    // `.exec(` is RegExp.prototype.exec in parseGithubRepo, not a process launch.
    expect(source).not.toMatch(/child_process|openExternal|writeFile|spawn|(?<!\.)\bexec(File|Sync)?\(/);
  });

  it("the link is opened only through the http(s) check, which refuses the other schemes", () => {
    const main = fs.readFileSync(path.join(__dirname, "..", "main.ts"), "utf8");
    expect(main).toMatch(/setWindowOpenHandler\(\(\{ url \}\) => \{\s*void openExternalUrl\(url\);/);
    for (const bad of ["javascript:alert(1)", "file:///etc/passwd", "smb://evil/share", "data:text/html,x"]) {
      expect(externalHttpUrl(bad)).toBeNull();
    }
    expect(externalHttpUrl(PAGE("v0.4.0"))).toBe(PAGE("v0.4.0"));
  });
});

describe("failures stay quiet (positive controls)", () => {
  it.each([
    ["a server error", { status: 500, body: { message: "boom" } }],
    ["a body that is not JSON", { text: "<html>rate limited</html>" }],
    ["no tag", { body: { html_url: PAGE("v9.9.9") } }],
    ["an older release", { body: release("v0.1.0") }],
  ])("%s gives no update", async (_name, route) => {
    const { result } = await check({ [FEED]: route as Route });
    expect(result.status).not.toBe("available");
  });

  it("a network failure is an error", async () => {
    const { result } = await check({});
    expect(result).toEqual({ status: "error", current: "0.3.1" });
  });
});

describe("the repository the feed is built from is a plain github.com repository (SR-75)", () => {
  // The feed address is https://api.github.com/repos/<owner>/<repo>/releases/latest,
  // so a "." or ".." name moves it to another API path (fetch resolves dot
  // segments), and a repository on another host must not be read as GitHub's.
  it.each([
    ["'..' as repository", "https://github.com/a/.."],
    ["'..' as owner", "https://github.com/../b"],
    ["'.' as owner", "https://github.com/./b"],
    ["'.' as repository", "https://github.com/a/."],
    ["'..' hidden by .git", "git+https://github.com/a/...git"],
    ["'..' as owner in the scp form", "git@github.com:../b.git"],
    ["github.com in another host's path", "https://evil.com/github.com/a/b"],
    ["github.com in another host's query", "https://evil.com/?x=github.com/a/b"],
    ["a host ending in github.com", "https://notgithub.com/a/b"],
    ["a host starting with github.com", "https://github.com.evil.com/a/b"],
    ["user-info before another host", "https://github.com@evil.com/a/b"],
    ["user-info on github.com over https", "https://user:pw@github.com/a/b"],
    ["another port", "https://github.com:8443/a/b"],
    ["plain http", "http://github.com/a/b"],
    ["another host behind git+https", "git+https://evil.com/a/b.git"],
    ["another host in the scp form", "git@evil.com:a/b.git"],
    ["another host behind git+ssh", "git+ssh://git@evil.com/a/b.git"],
    ["an extra path", "https://github.com/a/b/tree/x"],
    ["a path that climbs back out", "https://github.com/a/b/../../evil/x"],
    ["a query", "https://github.com/a/b?x=1"],
    ["leading and trailing whitespace", " https://github.com/a/b "],
    ["whitespace inside a name", "https://github.com/a b/c"],
    ["an encoded '..'", "https://github.com/%2e%2e/b"],
    ["an encoded slash", "https://github.com/a%2fb/c"],
  ])("refuses %s: %s", async (_name, url) => {
    expect(parseGithubRepo({ repository: { url } })).toBeNull();
    expect(parseGithubRepo({ repository: url })).toBeNull();
    // And the check asks nothing: it reports that no repository is configured.
    const fake = fakeFetch({});
    const result = await checkForUpdate({ manifest: { version: "0.3.1", repository: { url } }, enabled: true, fetchImpl: fake.impl });
    expect(result).toEqual({ status: "unconfigured", current: "0.3.1" });
    expect(fake.calls).toEqual([]);
  });

  it.each([
    "git+https://github.com/Membrsltd/forge.git",
    "https://github.com/Membrsltd/forge",
    "https://github.com/Membrsltd/forge.git",
    "https://github.com/Membrsltd/forge/",
    "https://GitHub.com/Membrsltd/forge",
    "git@github.com:Membrsltd/forge.git",
    "git+ssh://git@github.com/Membrsltd/forge.git",
    "ssh://git@github.com/Membrsltd/forge.git",
    "git://github.com/Membrsltd/forge.git",
    "git+https://github.com/Membrsltd/forge.git#main",
  ])("still reads the ordinary form %s (positive control)", (url) => {
    expect(parseGithubRepo({ repository: { url } })).toEqual({ owner: "Membrsltd", repo: "forge" });
    expect(parseGithubRepo({ repository: url })).toEqual({ owner: "Membrsltd", repo: "forge" });
  });

  it("the bundled package.json still gives the feed for Membrsltd/forge (positive control)", () => {
    expect(parseGithubRepo(realManifest)).toEqual({ owner: "Membrsltd", repo: "forge" });
  });
});

describe("the release workflow (positive controls)", () => {
  const workflow = fs.readFileSync(path.join(repoRoot, ".github", "workflows", "release.yml"), "utf8");

  it("publishes SHA-256 checksums of every installer with the release", () => {
    expect(workflow).toMatch(/sha256sum \* > SHA256SUMS\.txt/);
  });

  it("only drafts a release, needs the tag to match the version, and never replaces a published release's files", () => {
    expect(workflow).toMatch(/--draft/);
    expect(workflow).toMatch(/--verify-tag/);
    expect(workflow).toMatch(/does not match package\.json version/);
    expect(workflow).toMatch(/is already published; not replacing its files/);
  });

  it("gives write access only to the job that drafts the release", () => {
    expect(workflow.match(/contents: write/g)).toHaveLength(1);
    expect(workflow).toMatch(/^permissions:\n {2}contents: read/m);
  });

  it("signs when certificates are set, and warns loudly when a build is unsigned", () => {
    expect(workflow).toMatch(/CSC_LINK=\$MAC_CSC_LINK/);
    expect(workflow).toMatch(/WIN_CSC_LINK=\$WIN_CSC_LINK/);
    expect(workflow).toMatch(/::warning::No Windows certificate/);
    expect(workflow).toMatch(/::warning::No macOS certificate/);
  });
});
