import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import {
  analysisVerdict,
  appEnv,
  lineSplitter,
  networkReachable,
  offlineReexec,
  parseAnalysisArgs,
  pollJob,
  reportProblem,
} from "./smoke-analysis-core.mjs";

describe("parseAnalysisArgs", () => {
  test("defaults to a 5 minute job timeout", () => {
    assert.deepEqual(parseAnalysisArgs([]), { timeoutMs: 300_000 });
  });
  test("--timeout=SECONDS sets the job timeout", () => {
    assert.deepEqual(parseAnalysisArgs(["--timeout=20"]), { timeoutMs: 20_000 });
  });
  test("rejects a timeout that is not a positive number, and unknown arguments", () => {
    for (const bad of [["--timeout=0"], ["--timeout=abc"], ["--timeout="], ["--dev"], ["extra"]]) {
      assert.throws(() => parseAnalysisArgs(bad), /usage: node scripts\/smoke-analysis\.mjs/, bad.join(" "));
    }
  });
});

describe("offlineReexec", () => {
  const base = {
    argv: ["--timeout=20"],
    env: { PATH: "/bin", DISPLAY: ":99" },
    uid: 1000,
    gid: 1001,
    execPath: "/usr/bin/node",
    script: "/repo/scripts/smoke-analysis.mjs",
  };
  test("re-runs the script in a new network namespace with only loopback, as the same user", () => {
    const plan = offlineReexec(base);
    assert.equal(plan.command, "unshare");
    assert.deepEqual(plan.args.slice(0, 2), ["--map-root-user", "--net"]);
    const [shell, flag, body, name, ...rest] = plan.args.slice(2);
    assert.equal(shell, "sh");
    assert.equal(flag, "-c");
    assert.match(body, /ip link set lo up/);
    assert.match(body, /exec unshare --map-user="\$u" --map-group="\$g"/);
    assert.equal(name, "sh");
    // xvfb-run inside: an X server outside the namespace may only listen on an
    // abstract socket (WSLg), and those are per network namespace.
    assert.deepEqual(rest, ["1000", "1001", "xvfb-run", "-a", "/usr/bin/node", "/repo/scripts/smoke-analysis.mjs", "--timeout=20"]);
    assert.equal(plan.env.FORGE_SMOKE_OFFLINE, "1");
    assert.equal(plan.env.DISPLAY, ":99");
  });
  test("the shell step brings loopback up, then runs exactly the script under its own xvfb-run as the caller's uid/gid", () => {
    // Run the real shell body against stub `ip` and `unshare` programs that
    // record their arguments, so what gets executed is checked, not the text.
    const bin = fs.mkdtempSync(path.join(os.tmpdir(), "smoke-reexec-test-"));
    try {
      const log = path.join(bin, "log");
      for (const name of ["ip", "unshare"]) {
        fs.writeFileSync(path.join(bin, name), `#!/bin/sh\necho "${name} $*" >> "${log}"\n`, { mode: 0o755 });
      }
      const plan = offlineReexec(base);
      const result = spawnSync("sh", plan.args.slice(3), { env: { PATH: `${bin}:/usr/bin:/bin` }, encoding: "utf8" });
      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(fs.readFileSync(log, "utf8").trim().split("\n"), [
        "ip link set lo up",
        "unshare --map-user=1000 --map-group=1001 -- xvfb-run -a /usr/bin/node /repo/scripts/smoke-analysis.mjs --timeout=20",
      ]);
    } finally {
      fs.rmSync(bin, { recursive: true, force: true });
    }
  });
  test("does nothing once inside the namespace", () => {
    assert.equal(offlineReexec({ ...base, env: { ...base.env, FORGE_SMOKE_OFFLINE: "1" } }), null);
  });
});

describe("appEnv", () => {
  const env = {
    PATH: "/bin",
    DISPLAY: ":99",
    DBUS_SESSION_BUS_ADDRESS: "unix:path=/tmp/bus",
    HOME: "/home/me",
    USERPROFILE: "C:\\Users\\me",
    ANTHROPIC_API_KEY: "sk-ant-x",
    OPENAI_API_KEY: "sk-x",
    GEMINI_API_KEY: "g",
    GITHUB_TOKEN: "ghp",
    CLAUDE_CODE_OAUTH_TOKEN: "oat",
    AWS_SECRET_ACCESS_KEY: "aws",
    SERPAPI_KEY: "serp",
    MY_PASSWORD: "pw",
    ELECTRON_RUN_AS_NODE: "1",
    VITE_DEV_SERVER_URL: "http://localhost:5173",
    WAYLAND_DISPLAY: "wayland-0",
  };
  const result = appEnv(env, { home: "/tmp/smoke/home" });
  test("drops anything that looks like a key, token, secret or password", () => {
    for (const name of ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY", "GITHUB_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN", "AWS_SECRET_ACCESS_KEY", "SERPAPI_KEY", "MY_PASSWORD"]) {
      assert.equal(name in result, false, name);
    }
  });
  test("points HOME (and USERPROFILE) at a throwaway dir, so ~/.claude credentials are out of reach", () => {
    assert.equal(result.HOME, "/tmp/smoke/home");
    assert.equal(result.USERPROFILE, "/tmp/smoke/home");
  });
  test("forces a real X11 launch of the built app", () => {
    for (const name of ["ELECTRON_RUN_AS_NODE", "VITE_DEV_SERVER_URL", "WAYLAND_DISPLAY"]) assert.equal(name in result, false, name);
  });
  test("keeps what the launch needs, and leaves the input alone", () => {
    assert.equal(result.PATH, "/bin");
    assert.equal(result.DISPLAY, ":99");
    assert.equal(result.DBUS_SESSION_BUS_ADDRESS, "unix:path=/tmp/bus");
    assert.equal(env.ANTHROPIC_API_KEY, "sk-ant-x");
    assert.equal(env.HOME, "/home/me");
  });
});

describe("networkReachable", () => {
  const refuse = async () => {
    throw Object.assign(new Error("getaddrinfo EAI_AGAIN"), { code: "EAI_AGAIN" });
  };
  test("false when name lookups and direct connections both fail", async () => {
    assert.equal(await networkReachable({ lookup: refuse, connect: refuse }), false);
  });
  test("true when a name resolves", async () => {
    assert.equal(await networkReachable({ lookup: async () => "93.184.215.14", connect: refuse }), true);
  });
  test("true when a direct connection to a public address works", async () => {
    assert.equal(await networkReachable({ lookup: refuse, connect: async () => true }), true);
  });
});

describe("pollJob", () => {
  const clock = () => {
    let t = 0;
    return { now: () => t, sleep: async (ms) => void (t += ms) };
  };
  test("polls until the job reaches a final status and returns it", async () => {
    const statuses = ["queued", "running", "running", "completed"];
    const seen = [];
    const result = await pollJob({
      getJob: async () => ({ id: "j", status: statuses.shift() }),
      timeoutMs: 60_000,
      intervalMs: 1_000,
      onUpdate: (job) => seen.push(job.status),
      ...clock(),
    });
    assert.equal(result.timedOut, false);
    assert.equal(result.job.status, "completed");
    assert.deepEqual(seen, ["queued", "running", "running", "completed"]);
  });
  test("failed and cancelled are final too", async () => {
    for (const status of ["failed", "cancelled"]) {
      const result = await pollJob({ getJob: async () => ({ status }), timeoutMs: 10_000, intervalMs: 1_000, ...clock() });
      assert.deepEqual([result.timedOut, result.job.status], [false, status]);
    }
  });
  test("gives up at the timeout with the last status it saw", async () => {
    let calls = 0;
    const result = await pollJob({
      getJob: async () => (calls++, { status: "running" }),
      timeoutMs: 5_000,
      intervalMs: 1_000,
      ...clock(),
    });
    assert.equal(result.timedOut, true);
    assert.equal(result.job.status, "running");
    assert.ok(calls >= 5 && calls <= 7, `polled ${calls} times`);
  });
  test("a job that disappears (getJob returns null) is not completed", async () => {
    const result = await pollJob({ getJob: async () => null, timeoutMs: 3_000, intervalMs: 1_000, ...clock() });
    assert.equal(result.timedOut, true);
    assert.equal(result.job, null);
  });
});

describe("reportProblem", () => {
  const ids = { jobId: "j1", projectId: "p1" };
  test("null for a report of this job and project with a payload", () => {
    assert.equal(reportProblem({ id: "r", jobId: "j1", projectId: "p1", payloadKeys: 17 }, ids), null);
  });
  test("explains a missing report", () => {
    assert.match(reportProblem(null, ids), /no report was saved/);
    assert.match(reportProblem(undefined, ids), /no report was saved/);
  });
  test("explains a report for another job or project, or with an empty payload", () => {
    assert.match(reportProblem({ id: "r", jobId: "j2", projectId: "p1", payloadKeys: 3 }, ids), /does not match/);
    assert.match(reportProblem({ id: "r", jobId: "j1", projectId: "p2", payloadKeys: 3 }, ids), /does not match/);
    assert.match(reportProblem({ id: "r", jobId: "j1", projectId: "p1", payloadKeys: 0 }, ids), /empty payload/);
  });
});

describe("analysisVerdict", () => {
  const good = {
    loaded: true,
    exit: { code: 0, signal: null },
    jobStatus: "completed",
    timedOut: false,
    report: { id: "r" },
    problems: [],
    stderrLines: [],
    rendererErrors: [],
  };
  test("passes only when every check holds", () => {
    assert.deepEqual(analysisVerdict(good), { ok: true, reasons: [] });
  });
  const cases = [
    ["window never loaded", { loaded: false }, /window/],
    ["app exited non-zero", { exit: { code: 1, signal: null } }, /exit/],
    ["app was killed", { exit: { code: null, signal: "SIGKILL" } }, /exit/],
    ["job failed", { jobStatus: "failed" }, /failed/],
    ["job timed out", { jobStatus: "running", timedOut: true }, /did not finish/],
    ["no report", { report: null }, /report/],
    ["a problem driving the app", { problems: ["createProject returned null"] }, /createProject/],
    ["main stderr", { stderrLines: ["boom"] }, /stderr/],
    ["renderer error", { rendererErrors: ["console.error: x"] }, /renderer/],
  ];
  for (const [name, change, reason] of cases) {
    test(`fails on: ${name}`, () => {
      const verdict = analysisVerdict({ ...good, ...change });
      assert.equal(verdict.ok, false);
      assert.ok(verdict.reasons.some((r) => reason.test(r)), JSON.stringify(verdict.reasons));
    });
  }
});

describe("lineSplitter", () => {
  test("returns whole lines only, however the stream is chunked", () => {
    const split = lineSplitter();
    assert.deepEqual(split.push("PROBE one\nPRO"), ["PROBE one"]);
    assert.deepEqual(split.push("BE two\n"), ["PROBE two"]);
    assert.deepEqual(split.push("three"), []);
    assert.deepEqual(split.end(), ["three"]);
  });
  test("never yields an empty trailing line for output that ends in a newline", () => {
    const split = lineSplitter();
    assert.deepEqual(split.push("a\nb\n"), ["a", "b"]);
    assert.deepEqual(split.end(), []);
  });
  test("drops blank lines and Windows line endings", () => {
    const split = lineSplitter();
    assert.deepEqual(split.push("a\r\n\n  \nb\n"), ["a", "b"]);
  });
});
