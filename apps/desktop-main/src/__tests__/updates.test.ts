import { checkForUpdate, isNewerVersion, parseGithubRepo } from "../updates.js";

const manifest = (owner = "someone") => ({
  version: "0.2.0",
  repository: { url: `git+https://github.com/${owner}/feasibilityai.git` },
});

const respond = (body: unknown, ok = true) =>
  (async () => ({ ok, json: async () => body })) as unknown as typeof fetch;

describe("update check", () => {
  it("compares release numbers", () => {
    expect(isNewerVersion("0.3.0", "0.2.0")).toBe(true);
    expect(isNewerVersion("v0.2.1", "0.2.0")).toBe(true);
    expect(isNewerVersion("0.10.0", "0.9.9")).toBe(true);
    expect(isNewerVersion("0.2.0", "0.2.0")).toBe(false);
    expect(isNewerVersion("0.1.9", "0.2.0")).toBe(false);
    expect(isNewerVersion("0.2.0-beta.1", "0.2.0")).toBe(false);
  });

  it("reads the GitHub repository and ignores the template placeholder", () => {
    expect(parseGithubRepo(manifest())).toEqual({ owner: "someone", repo: "feasibilityai" });
    expect(parseGithubRepo(manifest("YOUR_GITHUB_USERNAME"))).toBeNull();
    expect(parseGithubRepo({ version: "1.0.0" })).toBeNull();
  });

  it("does not call the network when disabled or unconfigured", async () => {
    const fetchImpl = jest.fn() as unknown as typeof fetch;
    expect((await checkForUpdate({ manifest: manifest(), enabled: false, fetchImpl })).status).toBe("disabled");
    expect(
      (await checkForUpdate({ manifest: manifest("YOUR_GITHUB_USERNAME"), enabled: true, fetchImpl })).status
    ).toBe("unconfigured");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("reports a newer release with its page", async () => {
    const result = await checkForUpdate({
      manifest: manifest(),
      enabled: true,
      fetchImpl: respond({ tag_name: "v0.3.0", html_url: "https://github.com/someone/feasibilityai/releases/tag/v0.3.0" }),
    });
    expect(result).toEqual({
      status: "available",
      current: "0.2.0",
      latest: "0.3.0",
      url: "https://github.com/someone/feasibilityai/releases/tag/v0.3.0",
    });
  });

  it("stays quiet on the same version, bad links and failures", async () => {
    const run = (fetchImpl: typeof fetch) => checkForUpdate({ manifest: manifest(), enabled: true, fetchImpl });
    expect((await run(respond({ tag_name: "v0.2.0", html_url: "https://github.com/x/y" }))).status).toBe("current");
    expect((await run(respond({ tag_name: "v9.0.0", html_url: "https://evil.example/x" }))).status).toBe("current");
    expect((await run(respond({}, false))).status).toBe("error");
    expect(
      (await run((async () => {
        throw new Error("offline");
      }) as unknown as typeof fetch)).status
    ).toBe("error");
  });
});
