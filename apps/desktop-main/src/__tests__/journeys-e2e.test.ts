import fs from "node:fs";
import net from "node:net";
import ts from "typescript";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import childProcess from "node:child_process";

/**
 * Whole user journeys, end to end, in demo mode (useMockAgents).
 *
 * What is real: the IPC handlers in ipc.ts, the 11-stage pipeline, the demo
 * agents, the SQLite database and config file (in a fresh temp directory per
 * test), the report export and its zip. What is faked: Electron itself (the
 * window used to print PDFs records the page and returns fixed bytes), and,
 * where a journey needs the real-world stage to explore candidates (demo mode
 * skips it), the AI client and lab tools handed to the real explorer.
 *
 * Nothing may leave the computer or start a program: every fetch, socket
 * connection and child process is recorded and refused, and any attempt fails
 * the test in afterEach, even one the app caught and carried on from.
 */

let mockUserDataDir = "";
const mockHandlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
/** Every page the fake PDF window was asked to print. */
const mockPrinted: string[] = [];
const PDF_BYTES = Buffer.from("%PDF-1.4\n% printed by the test window\n%%EOF\n");

jest.mock("electron", () => {
  class FakePdfWindow {
    private html = "";
    webContents = {
      setWindowOpenHandler: () => undefined,
      on: () => undefined,
      printToPDF: async () => {
        mockPrinted.push(this.html);
        return Buffer.from("%PDF-1.4\n% printed by the test window\n%%EOF\n");
      },
    };
    async loadURL(url: string) {
      this.html = decodeURIComponent(url.replace(/^data:text\/html;charset=utf-8,/, ""));
    }
    isDestroyed() {
      return false;
    }
    close() {
      return undefined;
    }
    static getFocusedWindow() {
      return null;
    }
    static getAllWindows() {
      return [];
    }
  }
  return {
    app: {
      getPath: (name: string) => (name === "userData" ? mockUserDataDir : `${mockUserDataDir}/${name}`),
      getAppPath: () => mockUserDataDir,
      getVersion: () => "0.0.0-test",
      isPackaged: false,
      commandLine: { hasSwitch: () => false },
      getGPUInfo: async () => ({}),
      getGPUFeatureStatus: () => ({}),
    },
    ipcMain: {
      handle: (channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) => {
        mockHandlers.set(channel, handler);
      },
      on: (channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) => {
        mockHandlers.set(channel, handler);
      },
      removeHandler: (channel: string) => mockHandlers.delete(channel),
    },
    dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }), showSaveDialog: async () => ({ canceled: true }) },
    shell: { openExternal: async () => undefined, showItemInFolder: () => undefined },
    BrowserWindow: FakePdfWindow,
    safeStorage: {
      isEncryptionAvailable: () => false,
      encryptString: (value: string) => Buffer.from(value),
      decryptString: (value: Buffer) => value.toString(),
    },
  };
});

import * as agentsModule from "../analysis-agents.js";
import * as mediaRoots from "../media-roots.js";
import { exploreCandidates } from "../analysis-agents.js";
import { registerIpcHandlers } from "../ipc.js";
import { completeJob, createDatabase, createJob, getJob, getLatestReport, getReportByJob, listJobs } from "../db.js";
import type { JobRecord, LabResults, ReportPayload } from "../db.js";
import type { ExplorerLabs } from "../labs/explorer.js";

let db: ReturnType<typeof createDatabase> | null = null;

/** Everything that tried to leave the computer or start a program. */
let escapes: string[] = [];
const realFetch = globalThis.fetch;
const realConnect = net.Socket.prototype.connect;

beforeEach(() => {
  mockUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "forge-journey-"));
  mockHandlers.clear();
  mockPrinted.length = 0;
  escapes = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    escapes.push(`fetch ${href}`);
    throw new TypeError(`Network access is blocked in journeys: ${href}`);
  }) as typeof fetch;
  (net.Socket.prototype as unknown as { connect: (...args: unknown[]) => net.Socket }).connect = function (this: net.Socket, ...args: unknown[]) {
    escapes.push(`socket ${JSON.stringify(args[0])}`);
    process.nextTick(() => this.destroy(new Error("Network access is blocked in journeys")));
    return this;
  };
  for (const name of ["spawn", "spawnSync", "execFile", "execFileSync", "exec", "execSync", "fork"] as const) {
    jest.spyOn(childProcess, name).mockImplementation(((command: unknown) => {
      escapes.push(`${name} ${String(command)}`);
      throw new Error("Starting programs is blocked in journeys");
    }) as never);
  }
  db = createDatabase();
  registerIpcHandlers(db);
});

afterEach(async () => {
  // Let a cancelled or finished run release what it holds before the files go.
  await new Promise((resolve) => setTimeout(resolve, 20));
  try {
    expect(escapes).toEqual([]);
  } finally {
    globalThis.fetch = realFetch;
    net.Socket.prototype.connect = realConnect;
    jest.restoreAllMocks();
    db?.close();
    db = null;
    fs.rmSync(mockUserDataDir, { recursive: true, force: true });
  }
});

/** What the renderer gets back from ipcRenderer.invoke: the handler's result, or its error. */
const invoke = async (channel: string, ...args: unknown[]) => {
  const handler = mockHandlers.get(channel);
  if (!handler) throw new Error(`No handler registered for '${channel}'`);
  return handler({ sender: { isDestroyed: () => true, send: () => undefined } }, ...args);
};

const until = async (done: () => boolean, what: string) => {
  for (let i = 0; i < 2000 && !done(); i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  if (!done()) throw new Error(`Timed out waiting for ${what}`);
};

const finished = async (jobId: string) => {
  await until(() => getJob(db!, jobId)?.status !== "running", `job ${jobId} to finish`);
  return getJob(db!, jobId) as JobRecord;
};

type Idea = { title: string; summary: string; description: string; constraints: string; assumptions: string; targetUsers: string; environment: string };

const IDEAS: Record<string, Idea> = {
  hardware: {
    title: "Solar-powered bike lock",
    summary: "A bike lock that charges from a small solar panel and alerts the owner's phone if tampered with.",
    description: "A hardened steel D-lock with a thin solar strip and a Bluetooth alarm.",
    constraints: "Under 500 g\nUnder 80 GBP retail",
    assumptions: "Owner carries a phone",
    targetUsers: "Urban commuters",
    environment: "Outdoors, all weather",
  },
  health: {
    title: "Slow-release joint anti-inflammatory patch",
    summary: "A skin patch that releases a low dose of an anti-inflammatory over three days for knee osteoarthritis.",
    description: "A matrix patch delivering a known NSAID through the skin at a steady rate.",
    constraints: "Regulated as a medicine\nThree-day wear",
    assumptions: "Skin permeation is high enough",
    targetUsers: "Adults with knee osteoarthritis",
    environment: "Daily wear at home",
  },
  software: {
    title: "Carbon accounting app for small cafes",
    summary: "A phone app that turns supplier invoices into a monthly carbon footprint for independent cafes.",
    description: "Photograph invoices; the app matches items to emission factors and reports a monthly figure.",
    constraints: "Under 15 GBP a month\nWorks offline",
    assumptions: "Invoices are legible",
    targetUsers: "Independent cafe owners",
    environment: "Phones in a busy shop",
  },
};

/** The steps a person takes before pressing Run: settings, a project, its draft, the disclaimer. */
const newProject = async (idea: Idea) => {
  await invoke("config:save", { useMockAgents: true });
  const project = (await invoke("project:create", idea.title)) as { id: string };
  await invoke("draft:save", project.id, idea);
  await invoke("settings:accept-disclaimer", project.id);
  return project;
};

/** Reads a stored (uncompressed) zip the way unzip does: from the central directory. Checks every CRC. */
const readZip = (buffer: Buffer) => {
  const eocd = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  expect(eocd).toBeGreaterThanOrEqual(0);
  expect(eocd + 22).toBe(buffer.length);
  const count = buffer.readUInt16LE(eocd + 10);
  const cdSize = buffer.readUInt32LE(eocd + 12);
  const cdOffset = buffer.readUInt32LE(eocd + 16);
  expect(cdOffset + cdSize).toBe(eocd);
  const files = new Map<string, Buffer>();
  let at = cdOffset;
  for (let i = 0; i < count; i += 1) {
    expect(buffer.readUInt32LE(at)).toBe(0x02014b50);
    const method = buffer.readUInt16LE(at + 10);
    const crc = buffer.readUInt32LE(at + 16);
    const size = buffer.readUInt32LE(at + 20);
    const nameLength = buffer.readUInt16LE(at + 28);
    const extraLength = buffer.readUInt16LE(at + 30);
    const commentLength = buffer.readUInt16LE(at + 32);
    const localOffset = buffer.readUInt32LE(at + 42);
    const name = buffer.subarray(at + 46, at + 46 + nameLength).toString("utf8");
    expect(method).toBe(0);
    expect(buffer.readUInt32LE(localOffset)).toBe(0x04034b50);
    const dataStart = localOffset + 30 + buffer.readUInt16LE(localOffset + 26) + buffer.readUInt16LE(localOffset + 28);
    const data = buffer.subarray(dataStart, dataStart + size);
    expect(zlib.crc32(data) >>> 0).toBe(crc);
    // A safe name: relative, forward slashes, no way out of the folder it is unpacked into.
    expect(name).not.toMatch(/^\/|\\|(^|\/)\.\.(\/|$)|^[a-z]:/i);
    files.set(name, Buffer.from(data));
    at += 46 + nameLength + extraLength + commentLength;
  }
  return files;
};

const STAGES = ["parse", "evidence", "technical", "novelty", "modelling", "realworld", "scoring", "review", "prototype", "cad", "simulation"];
const DEMO_REALWORLD = "Real-world simulations are not run in demo or offline mode (they need an AI connection).";

const runStatuses = (projectId: string) =>
  (db!.prepare("SELECT status FROM analysis_runs WHERE project_id = ? ORDER BY rowid").all(projectId) as { status: string }[]).map((row) => row.status);
const messages = (job: JobRecord) => job.logs.map((entry) => entry.message);

/** Exports the job's report as a zip and reads it back. */
const exportZip = async (projectId: string, jobId: string) => {
  const result = (await invoke("report:export-bundle", { projectId, jobId, format: "zip" })) as { bundlePath: string; format: string };
  expect(result.format).toBe("zip");
  expect(path.relative(path.join(mockUserDataDir, "exports", "bundles"), result.bundlePath)).toMatch(/^bundle-[^/\\]+\.zip$/);
  return { ...result, files: readZip(fs.readFileSync(result.bundlePath)) };
};

describe("journey: an idea to a verdict, a saved report and an exported zip", () => {
  it.each(Object.keys(IDEAS))("%s idea: every stage runs, the verdict and report are saved, and the zip holds that report", async (domain) => {
    const idea = IDEAS[domain];
    const project = await newProject(idea);
    const started = (await invoke("analysis:start", { projectId: project.id })) as JobRecord;
    expect(started.status).toBe("running");
    const job = await finished(started.id);

    // The persisted job: completed, every stage finished, the demo skip said out loud.
    expect(job.status).toBe("completed");
    expect(job.endedAt).not.toBeNull();
    expect(job.stages).toEqual(Object.fromEntries(STAGES.map((stage) => [stage, stage === "realworld" ? "skipped" : "completed"])));
    expect(job.logs.find((entry) => entry.stage === "realworld" && entry.status === "skipped")?.message).toBe(DEMO_REALWORLD);
    expect(job.logs.filter((entry) => entry.status === "failed")).toEqual([]);
    expect(messages(job).at(-1)).toBe("Analysis complete");
    expect(await invoke("analysis:get", job.id)).toEqual(job);
    expect(runStatuses(project.id)).toEqual(["completed"]);

    // The idea as the pipeline understood it, from this project's draft.
    const parsed = (await invoke("parsed:get", project.id)) as { title: string; summary: string };
    expect(parsed.title).toBe(idea.title);
    expect(parsed.summary).toBe(idea.summary);

    // The saved report, with a verdict about this idea.
    const report = (await invoke("report:by-job", job.id)) as { jobId: string; projectId: string; payload: ReportPayload };
    expect(report.jobId).toBe(job.id);
    expect(report.projectId).toBe(project.id);
    expect(await invoke("report:latest", project.id)).toEqual(report);
    const payload = report.payload;
    expect(payload.analysisMode).toBe("demo");
    expect(["Go", "Hold", "No-go"]).toContain(payload.decision?.verdict);
    expect(payload.decision?.nextSteps?.[0]).toContain(idea.title);
    for (const value of [payload.scorecard.overall, payload.scorecard.technicalPlausibility, payload.decision!.confidence]) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(100);
    }
    expect(payload.evidence?.count).toBeGreaterThan(0);

    // The exported zip: the same report, the run's PDF, recorded against this job.
    const bundle = await exportZip(project.id, job.id);
    expect([...bundle.files.keys()].sort()).toEqual(["report.json", "report.pdf"]);
    const exported = JSON.parse(bundle.files.get("report.json")!.toString("utf8"));
    expect(exported.meta).toMatchObject({ projectId: project.id, jobId: job.id });
    expect(exported.report).toEqual(payload);
    expect(exported.media).toEqual([]);
    expect(bundle.files.get("report.pdf")).toEqual(PDF_BYTES);
    expect(mockPrinted).toHaveLength(1);
    expect(mockPrinted[0]).toContain(`Forge Run ${job.id.slice(0, 8)}`);
    expect(mockPrinted[0]).toContain("Analysis complete");
    expect(await invoke("report:list-bundles", project.id)).toEqual([
      expect.objectContaining({ projectId: project.id, jobId: job.id, format: "zip", filePath: bundle.bundlePath }),
    ]);
  });
});

/* ------------------------------------------------------------------------ */
/* Seams for the cancel and budget journeys                                  */
/* ------------------------------------------------------------------------ */

type Agents = ReturnType<typeof agentsModule.createAnalysisAgents>;

/** Wraps the real demo agents, replacing only the helpers given. They see the run's abort signal. */
const overrideAgents = (overrides: (real: Agents, signal: AbortSignal | undefined) => Partial<Agents>) => {
  const realFactory = agentsModule.createAnalysisAgents;
  jest.spyOn(agentsModule, "createAnalysisAgents").mockImplementation((...args) => {
    const real = realFactory(...args);
    return { ...real, ...overrides(real, args[0]?.signal) };
  });
};

const abortError = () => Object.assign(new Error("This operation was aborted"), { name: "AbortError" });

/** A drug-domain real-world outcome, as the lab router leaves it, for the explorer to work on. */
const drugOutcome = (): { message: string; labResults: LabResults } => ({
  message: "Real-world checks ran.",
  labResults: {
    domain: "drug",
    secondaryDomains: [],
    ran: {
      bioactivity: false, trials: false, targets: false, cheminfo: false, docking: false,
      circuit: false, physics: false, fda: false, protein: false, papers: false,
      market: false, unitEconomics: false, secEdgar: false, github: false,
      worldBank: false, math: false, engineering: false, europePmc: false,
      explorer: false, materials: false,
    },
    compounds: [],
  } as unknown as LabResults,
});

const cox2 = { key: "cox2", label: "COX-2", description: "Cyclo-oxygenase 2", uniprot: "P35354", pdb: "5KIR", diseaseHints: ["pain", "inflammation"] };
const notInstalled = (name: string) => async (): Promise<never> => {
  throw new Error(`${name} is not installed`);
};

/** The AI the explorer talks to: six drug candidates per request, and a record of every request. */
const explorerClient = (onChat?: () => void) => {
  const prompts: string[] = [];
  return {
    prompts,
    chat: async (messagesIn: { content: string }[]) => {
      prompts.push(messagesIn.map((entry) => entry.content).join("\n"));
      onChat?.();
      return JSON.stringify({
        candidates: Array.from({ length: 6 }, (_, i) => ({
          title: `Candidate ${prompts.length}-${i + 1}`,
          rationale: "r",
          smiles: `C${"C".repeat(i)}O`,
          name: `compound ${i + 1}`,
          novel: true,
          receptor_key: "cox2",
          disease: "osteoarthritis",
        })),
      });
    },
  };
};

const explorerLabs = (over: Partial<ExplorerLabs> = {}): ExplorerLabs =>
  ({
    listTargets: () => [cox2],
    probeLabs: async () => ({
      python: "/fake/python3", pythonVersion: "3.11.0",
      canCheminfo: true, canDock: true, canCircuit: false, canPhysics: false, canMath: false, canStats: false,
      canBusiness: false, canEngineering: false, canAlphaFold: false, canNgspice: false, canBoltz2: false, canRfdiffusion: false,
    }),
    runCheminfo: async (smiles: string) => ({
      smilesCanonical: smiles, molecularWeight: 180, logP: 1.2, hBondDonors: 1, hBondAcceptors: 4,
      polarSurfaceArea: 63, rotatableBonds: 3, heavyAtoms: 13, qedDrugLikeness: 0.6,
      lipinskiBreaks: [], veberBreaks: [], structuralAlerts: [], predictedLogBb: 0, likelyCrossesBloodBrainBarrier: false,
    }),
    runDock: async () => ({ target: cox2, smiles: "CCO", bestAffinity: -7.5, poses: [{ affinityKcalPerMol: -7.5 }], exhaustiveness: 8, seconds: 1 }),
    runAlphaFoldDock: notInstalled("AlphaFold docking"),
    runMaterialLookup: notInstalled("the materials table"),
    runPhysicsCheck: notInstalled("the units check"),
    runCircuit: notInstalled("the circuit solver"),
    runCircuitDynamic: notInstalled("the dynamic circuit solver"),
    runMarketSize: notInstalled("the market model"),
    runUnitEconomics: notInstalled("the unit economics model"),
    runMathSolve: notInstalled("SymPy"),
    runMathConjecture: notInstalled("the conjecture checker"),
    runMathDiscover: notInstalled("the relation search"),
    runBeamBending: notInstalled("the beam lab"),
    runColumnBuckling: notInstalled("the column lab"),
    runHeatConduction: notInstalled("the heat lab"),
    runBoltz2: notInstalled("Boltz-2"),
    runUniprotSequence: notInstalled("the UniProt lookup"),
    fetchChemblBioactivity: async () => null,
    fetchClinicalTrials: async () => null,
    fetchOpenFda: async () => null,
    fetchSecEdgar: async () => null,
    ...over,
  }) as ExplorerLabs;

/** The real-world stage, as it runs with an AI: the real explorer on the router's outcome. */
const exploringRealworld = (options: { client: ReturnType<typeof explorerClient>; labs: ExplorerLabs; now?: () => number }) =>
  overrideAgents((_real, signal) => ({
    realworld: async (parsedIdea) => {
      const outcome = drugOutcome();
      await exploreCandidates(outcome, { parsedIdea: parsedIdea!, client: options.client, depth: "fast", labs: options.labs, signal, now: options.now });
      return outcome;
    },
  }));

/* ------------------------------------------------------------------------ */

describe("journey: cancelled part-way", () => {
  it("cancelled during a stage: that stage is cancelled, the ones it never reached are recorded as skipped, and no report is saved", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let noveltyStarted = false;
    overrideAgents((real) => ({
      novelty: async (...args: Parameters<Agents["novelty"]>) => {
        noveltyStarted = true;
        await gate;
        return real.novelty(...args);
      },
    }));
    const project = await newProject(IDEAS.hardware);
    const started = (await invoke("analysis:start", { projectId: project.id })) as JobRecord;
    await until(() => noveltyStarted, "the novelty stage to start");
    expect(await invoke("analysis:cancel", started.id)).toEqual({ status: "cancelling" });
    release();
    const job = await finished(started.id);

    expect(job.status).toBe("cancelled");
    expect(job.stages).toEqual({
      parse: "completed", evidence: "completed", technical: "completed",
      novelty: "cancelled",
      modelling: "skipped", realworld: "skipped", scoring: "skipped", review: "skipped",
      prototype: "skipped", cad: "skipped", simulation: "skipped",
    });
    expect(messages(job)).toEqual(expect.arrayContaining(["Cancellation requested by user.", "Stage cancelled: Novelty check.", "Analysis cancelled."]));
    expect(messages(job)).not.toContain("Analysis complete");
    expect(job.logs.filter((entry) => entry.status === "failed")).toEqual([]);
    expect(runStatuses(project.id)).toEqual(["cancelled"]);
    // No report: not for this job, not as the project's latest, and nothing to export.
    expect(getReportByJob(db!, job.id)).toBeNull();
    expect(await invoke("report:latest", project.id)).toBeNull();
    await expect(invoke("report:export-bundle", { projectId: project.id, jobId: job.id })).rejects.toThrow("Report not found for bundle export.");
    expect(await invoke("report:list-bundles", project.id)).toEqual([]);
  });

  it("cancelled while the explorer measures candidates: it stops measuring, the stages after it are recorded as skipped, and no report is saved", async () => {
    const client = explorerClient();
    let measuring = 0;
    const labs = explorerLabs({
      runCheminfo: (_smiles: string, options?: { signal?: AbortSignal }) => {
        measuring += 1;
        return new Promise((_resolve, reject) => options?.signal?.addEventListener("abort", () => reject(abortError()), { once: true }));
      },
    });
    exploringRealworld({ client, labs });
    const project = await newProject(IDEAS.health);
    const started = (await invoke("analysis:start", { projectId: project.id })) as JobRecord;
    await until(() => measuring > 0, "the explorer to start measuring");
    const measuringAtCancel = measuring;
    expect(await invoke("analysis:cancel", started.id)).toEqual({ status: "cancelling" });
    const job = await finished(started.id);
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(job.status).toBe("cancelled");
    expect(job.stages).toEqual({
      parse: "completed", evidence: "completed", technical: "completed", novelty: "completed", modelling: "completed",
      realworld: "cancelled",
      scoring: "skipped", review: "skipped", prototype: "skipped", cad: "skipped", simulation: "skipped",
    });
    // One request for candidates; no second round, and no candidate started after the cancel.
    expect(client.prompts).toHaveLength(1);
    expect(measuring).toBe(measuringAtCancel);
    expect(measuring).toBeLessThanOrEqual(3);
    expect(messages(job)).toEqual(expect.arrayContaining(["Stage cancelled: Real-world simulations.", "Analysis cancelled."]));
    expect(runStatuses(project.id)).toEqual(["cancelled"]);
    expect(getReportByJob(db!, job.id)).toBeNull();
    expect(await invoke("report:latest", project.id)).toBeNull();
  });
});

describe("journey: a stage fails part-way", () => {
  it("the failed stage is recorded, the ones after it as skipped, no verdict is published and the run counts as failed", async () => {
    overrideAgents(() => ({
      technical: async () => {
        throw new Error("The model stopped answering");
      },
    }));
    const project = await newProject(IDEAS.software);
    const job = await finished(((await invoke("analysis:start", { projectId: project.id })) as JobRecord).id);

    expect(job.status).toBe("failed");
    expect(job.stages).toEqual({
      parse: "completed", evidence: "completed",
      technical: "failed",
      novelty: "skipped", modelling: "skipped", realworld: "skipped", scoring: "skipped",
      review: "skipped", prototype: "skipped", cad: "skipped", simulation: "skipped",
    });
    expect(messages(job)).toEqual(expect.arrayContaining(["Stage failed: Technical reasoning - The model stopped answering"]));
    expect(runStatuses(project.id)).toEqual(["failed"]);
    expect(getReportByJob(db!, job.id)).toBeNull();
    expect(await invoke("report:latest", project.id)).toBeNull();
  });
});

describe("journey: the explorer runs out of its time budget", () => {
  const MINUTE = 60_000;

  it("before any candidate is measured: it stops, the report says why, and the run still finishes", async () => {
    let clock = 0;
    // Each request for candidates takes six minutes: past the five-minute budget of a fast run.
    const client = explorerClient(() => (clock += 6 * MINUTE));
    let measured = 0;
    exploringRealworld({ client, labs: explorerLabs({ runCheminfo: async () => { measured += 1; throw new Error("not reached"); } }), now: () => clock });
    const project = await newProject(IDEAS.health);
    const started = (await invoke("analysis:start", { projectId: project.id })) as JobRecord;
    const job = await finished(started.id);

    expect(client.prompts).toHaveLength(1);
    expect(measured).toBe(0);
    expect(job.status).toBe("completed");
    expect(job.stages).toEqual(Object.fromEntries(STAGES.map((stage) => [stage, "completed"])));
    const payload = getReportByJob(db!, job.id)!.payload;
    expect(payload.labResults?.skipped).toEqual([
      "Autonomous exploration stopped on its time budget after 360s, before any candidate finished: 6 were abandoned.",
    ]);
    expect(payload.labResults?.explorer).toBeUndefined();
    expect(runStatuses(project.id)).toEqual(["completed"]);
  });

  // QA-079 (open, QA_FINDINGS.md): out of time before any candidate finished,
  // the reason is added to the report's lab results, but the real-world
  // stage's entries in the run log do not mention the stop. Pinned with
  // it.failing: it fails while the finding is open; once fixed, make it an it.
  it.failing("QA-079: out of time before any candidate, the run log's real-world entry says it stopped on its time budget", async () => {
    let clock = 0;
    const client = explorerClient(() => (clock += 6 * MINUTE));
    exploringRealworld({ client, labs: explorerLabs({ runCheminfo: async () => { throw new Error("not reached"); } }), now: () => clock });
    const project = await newProject(IDEAS.health);
    const started = (await invoke("analysis:start", { projectId: project.id })) as JobRecord;
    const job = await finished(started.id);

    expect(job.status).toBe("completed");
    const realworld = job.logs.filter((entry) => entry.stage === "realworld").map((entry) => entry.message);
    expect(realworld.length).toBeGreaterThan(0);
    expect(realworld.some((message) => /time budget/i.test(message))).toBe(true);
  });

  it("after the first round: the second round is not run, and the report records the stop with what was found", async () => {
    let clock = 0;
    // Four minutes per request: the first round is measured, the second is asked for and then abandoned.
    const client = explorerClient(() => (clock += 4 * MINUTE));
    exploringRealworld({ client, labs: explorerLabs(), now: () => clock });
    const project = await newProject(IDEAS.health);
    const started = (await invoke("analysis:start", { projectId: project.id })) as JobRecord;
    const job = await finished(started.id);

    expect(job.status).toBe("completed");
    expect(job.stages.realworld).toBe("completed");
    const explorer = getReportByJob(db!, job.id)!.payload.labResults?.explorer;
    expect(explorer?.stoppedEarly).toMatchObject({ reason: "budget", budgetMs: 5 * MINUTE, completedRounds: 1, plannedRounds: 2 });
    expect(explorer?.rounds).toBe(1);
    expect(explorer?.candidates.map((candidate) => candidate.title).every((title) => title.startsWith("Candidate 1-"))).toBe(true);
    expect(runStatuses(project.id)).toEqual(["completed"]);
  });
});

describe("journey: reopen the app and run again", () => {
  it("keeps the earlier job, report, run and exported zip, reuses the saved idea, and adds the new run beside them", async () => {
    const project = await newProject(IDEAS.software);
    const first = await finished(((await invoke("analysis:start", { projectId: project.id })) as JobRecord).id);
    const firstReport = getReportByJob(db!, first.id)!;
    const firstBundle = await exportZip(project.id, first.id);
    const firstZipBytes = fs.readFileSync(firstBundle.bundlePath);

    // Quit and start again on the same files.
    db!.close();
    mockHandlers.clear();
    db = createDatabase();
    registerIpcHandlers(db);

    expect(getJob(db, first.id)).toEqual(first);
    expect(await invoke("report:by-job", first.id)).toEqual(firstReport);
    expect(runStatuses(project.id)).toEqual(["completed"]);
    expect(((await invoke("parsed:get", project.id)) as { title: string }).title).toBe(IDEAS.software.title);

    const second = await finished(((await invoke("analysis:start", { projectId: project.id })) as JobRecord).id);
    expect(second.id).not.toBe(first.id);
    expect(second.status).toBe("completed");
    expect(second.logs.find((entry) => entry.stage === "parse" && entry.status === "completed")?.message).toBe("Parsed idea loaded from storage.");

    // The earlier data is still there, unchanged, beside the new run.
    expect(listJobs(db, project.id).map((job) => job.id)).toEqual([second.id, first.id]);
    expect(getJob(db, first.id)).toEqual(first);
    expect(getReportByJob(db, first.id)).toEqual(firstReport);
    expect(getLatestReport(db, project.id)?.jobId).toBe(second.id);
    expect(runStatuses(project.id)).toEqual(["completed", "completed"]);
    expect(await invoke("report:list-bundles", project.id)).toEqual([expect.objectContaining({ jobId: first.id, filePath: firstBundle.bundlePath })]);
    expect(fs.readFileSync(firstBundle.bundlePath)).toEqual(firstZipBytes);

    // Exporting the earlier run now, with a newer one beside it, gives the earlier run's report, not the latest.
    const secondReport = getReportByJob(db, second.id)!;
    expect(secondReport.payload.generatedAt).not.toBe(firstReport.payload.generatedAt);
    const again = await exportZip(project.id, first.id);
    const exported = JSON.parse(again.files.get("report.json")!.toString("utf8"));
    expect(exported.meta).toMatchObject({ projectId: project.id, jobId: first.id });
    expect(exported.report).toEqual(firstReport.payload);
    expect(exported.report).not.toEqual(secondReport.payload);
    expect(await invoke("report:list-bundles", project.id)).toEqual(
      expect.arrayContaining([expect.objectContaining({ jobId: first.id, filePath: again.bundlePath })])
    );
  });
});

describe("journey: the other report exports (compliance pack, RFQ pack)", () => {
  it("each is a zip that opens, holds this job's report, and is refused without one or for another project's job", async () => {
    const project = await newProject(IDEAS.hardware);
    const job = await finished(((await invoke("analysis:start", { projectId: project.id })) as JobRecord).id);
    const payload = getReportByJob(db!, job.id)!.payload;

    const compliancePath = (await invoke("report:export-compliance-pack", { projectId: project.id, jobId: job.id })) as string;
    const compliance = readZip(fs.readFileSync(compliancePath));
    expect([...compliance.keys()].sort()).toEqual(["compliance-pack.json", "report.pdf"]);
    expect(JSON.parse(compliance.get("compliance-pack.json")!.toString("utf8"))).toMatchObject({
      projectId: project.id, jobId: job.id, summary: payload.summary, logs: job.logs,
    });
    expect(compliance.get("report.pdf")).toEqual(PDF_BYTES);

    const rfqPath = (await invoke("report:export-rfq-pack", { projectId: project.id, jobId: job.id })) as string;
    const rfq = readZip(fs.readFileSync(rfqPath));
    expect([...rfq.keys()].sort()).toEqual(["bom.csv", "rfq-pack.json"]);
    const materials = payload.simulation?.materials ?? [];
    expect(materials.length).toBeGreaterThan(0);
    const bom = rfq.get("bom.csv")!.toString("utf8").split("\n");
    expect(bom[0]).toBe("item,quantity,criticality,notes,unit_cost,total_cost");
    expect(bom.slice(1).map((row) => JSON.parse(`[${row}]`)[0])).toEqual(materials.map((item) => item.item));
    expect(JSON.parse(rfq.get("rfq-pack.json")!.toString("utf8"))).toMatchObject({ projectId: project.id, jobId: job.id, summary: payload.summary });

    // No report for the job: refused, nothing written.
    const other = await newProject(IDEAS.software);
    // A run that ended without a report, as a failed or cancelled one does.
    const reportless = createJob(db!, other.id, STAGES);
    completeJob(db!, reportless.id, "failed");
    for (const channel of ["report:export-compliance-pack", "report:export-rfq-pack"]) {
      await expect(invoke(channel, { projectId: other.id, jobId: reportless.id })).rejects.toThrow("Report not found");
    }
    // Another project's job: refused, as the bundle export already is.
    for (const channel of ["report:export-bundle", "report:export-compliance-pack", "report:export-rfq-pack"]) {
      await expect(invoke(channel, { projectId: other.id, jobId: job.id })).rejects.toThrow("Unknown project or job.");
    }
  });
});

/* ------------------------------------------------------------------------ */
/* The browser version: apps/web's server, gated by the launch key            */
/* ------------------------------------------------------------------------ */

const LAUNCH_KEY = "journey-launch-key-0123456789abcdef";
const APP_SHELL = '<!doctype html><title>Forge</title><script type="module" src="/assets/app-journey.js"></script><div id=root data-journey=app-shell></div>';
const APP_BUNDLE = "/* the app's code */ window.__journeyBundle = 'app-bundle-marker';";
const NOTICE = "Open Forge from the address printed when it started.";

/**
 * Loads apps/web/src/server.ts itself: the same source, compiled here for the
 * test runner. It is not started on a port (listen is replaced, so requests go
 * through fastify.inject), and the pieces it would load from the desktop app
 * are this test's: its Electron stand-in reports this test's folders, and the
 * handlers it registers are the real ones, on this test's database.
 */
/**
 * The browser version's real web-shim.ts, run against a fake window whose
 * address carries the launch key. Its fetch goes to the real server through
 * fastify.inject: the request is built with the platform's Request, so a body
 * of any kind the shim sends (JSON text, bytes, a Blob, a form) reaches the
 * server as the browser would send it. Returns the window.forge it installs.
 */
const loadWebShim = (server: { inject: (options: any) => Promise<any> }): any => {
  const source = fs.readFileSync(path.resolve(__dirname, "../../../desktop-renderer/src/web-shim.ts"), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  let cookie = "";
  const fakeFetch = async (url: string, init: RequestInit = {}) => {
    const request = new Request(new URL(url, "http://localhost"), init);
    // A browser on the printed address sends its own origin and host.
    const headers: Record<string, string> = { origin: "http://localhost", host: "localhost" };
    request.headers.forEach((value, name) => {
      headers[name] = value;
    });
    if (cookie) headers.cookie = cookie;
    const body = request.body ? Buffer.from(await request.arrayBuffer()) : undefined;
    const reply = await server.inject({ method: request.method, url, headers, payload: body });
    const setCookie = reply.headers["set-cookie"];
    if (setCookie) cookie = String(Array.isArray(setCookie) ? setCookie[0] : setCookie).split(";")[0];
    return new Response(reply.rawPayload.length ? reply.rawPayload : null, {
      status: reply.statusCode,
      headers: { "content-type": String(reply.headers["content-type"] ?? "") },
    });
  };
  const fakeWindow: any = {
    location: { hash: `#k=${LAUNCH_KEY}`, pathname: "/", search: "", reload: () => undefined },
    history: { replaceState: () => undefined },
    addEventListener: () => undefined,
    setTimeout: () => 0,
    open: () => null,
  };
  const fakeDocument = { getElementById: () => null, createElement: () => ({ style: {}, setAttribute() {}, append() {} }), body: { append() {} } };
  const module = { exports: {} };
  new Function("window", "document", "fetch", "require", "exports", "module", outputText)(
    fakeWindow,
    fakeDocument,
    fakeFetch,
    require,
    module.exports,
    module
  );
  expect(fakeWindow.forge).toBeDefined();
  return fakeWindow.forge;
};

const loadWebServer = async () => {
  const webSrc = path.resolve(__dirname, "../../../web/src");
  // The server finds the renderer build next to itself: give it a folder with a page shell in it.
  const fakeWebSrc = path.join(mockUserDataDir, "checkout", "apps", "web", "src");
  const rendererDist = path.join(mockUserDataDir, "checkout", "apps", "desktop-renderer", "dist");
  fs.mkdirSync(fakeWebSrc, { recursive: true });
  fs.mkdirSync(rendererDist, { recursive: true });
  fs.writeFileSync(path.join(rendererDist, "index.html"), APP_SHELL);
  fs.mkdirSync(path.join(rendererDist, "assets"));
  fs.writeFileSync(path.join(rendererDist, "assets", "app-journey.js"), APP_BUNDLE);
  fs.writeFileSync(path.join(rendererDist, "favicon.png"), "png-bytes");

  const source = fs.readFileSync(path.join(webSrc, "server.ts"), "utf8");
  expect(source.match(/import\.meta\.url/g)).toHaveLength(1);
  const { outputText } = ts.transpileModule(source.replace("import.meta.url", JSON.stringify(`file://${path.join(fakeWebSrc, "server.ts")}`)), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  });

  let registrar: ((name: string, handler: (event: unknown, ...args: unknown[]) => unknown) => void) | null = null;
  let instance: { inject: (options: object) => Promise<{ statusCode: number; body: string; headers: Record<string, unknown>; json: () => any }>; close: () => Promise<void> } | null = null;
  let listened!: () => void;
  const ready = new Promise<void>((resolve) => (listened = resolve));
  const printed: string[] = [];
  // Node's own loader, not the test runner's: @fastify/static depends on an
  // ES module (content-disposition), which Node 22 loads with require() and
  // the test runner cannot. (The runner's own "node:module" is its stand-in.)
  const nodeModule = process.getBuiltinModule("node:module") as typeof import("node:module");
  const nodeRequire = nodeModule.createRequire(path.join(webSrc, "server.ts"));
  const realFastify = nodeRequire("fastify");
  const fastifyFactory = Object.assign((options: object) => {
    const app = realFastify({ ...options, logger: false });
    app.listen = async () => listened();
    instance = app;
    return app;
  }, realFastify);
  fastifyFactory.default = fastifyFactory;
  const modules: Record<string, unknown> = {
    fastify: fastifyFactory,
    "@fastify/static": nodeRequire("@fastify/static"),
    "./shims/electron.js": {
      app: { getPath: (name: string) => (name === "userData" ? mockUserDataDir : path.join(mockUserDataDir, name)) },
      setIpcRouteRegistrar: (fn: typeof registrar) => (registrar = fn),
      setSsePush: () => undefined,
    },
    "../../desktop-main/src/userdata-migration.js": { migratePreviousUserData: () => ({ migrated: false }) },
    "../../desktop-main/src/db.js": { createDatabase: () => db },
    "../../desktop-main/src/ipc.js": {
      registerIpcHandlers: () => mockHandlers.forEach((handler, name) => registrar!(name, handler)),
    },
    /*
     * The real module, not a stub: the web adapter serves /media-abs through
     * the same resolver as the desktop forge-media: protocol so the two cannot
     * drift, and it imports nothing from Electron.
     */
    "../../desktop-main/src/media-roots.js": mediaRoots,
    /*
     * Also the real module: it hands out one-shot download grants, holds no
     * state the test needs to steer, and imports nothing from Electron.
     */
    /*
     * Transpiled from the real file rather than imported: importing across the
     * workspace would put apps/web under desktop-main's rootDir and break the
     * typecheck and the build. It hands out one-shot download grants, holds no
     * state the test steers, and imports nothing from Electron.
     */
    "./download-grants.js": (() => {
      const grantsSource = fs.readFileSync(path.join(webSrc, "download-grants.ts"), "utf8");
      const js = ts.transpileModule(grantsSource, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
      }).outputText;
      const grantsModule = { exports: {} as Record<string, unknown> };
      new Function("exports", "module", "require", js)(grantsModule.exports, grantsModule, require);
      return grantsModule.exports;
    })(),
  };
  const fakeRequire = (name: string) => {
    if (name in modules) return modules[name];
    if (name.startsWith("node:")) return require(name);
    throw new Error(`The web server asked for an unexpected module: ${name}`);
  };
  const fakeProcess = {
    env: { FORGE_WEB_LAUNCH_KEY: LAUNCH_KEY, HOST: "127.0.0.1", PORT: "3999" },
    stdout: { write: (text: string) => printed.push(text) },
    exit: (code: number) => {
      throw new Error(`The web server tried to exit with ${code}`);
    },
  };
  const evaluate = new Function("require", "exports", "module", "process", `return (async () => {\n${outputText}\n})();`);
  const moduleObject = { exports: {} };
  await evaluate(fakeRequire, moduleObject.exports, moduleObject, fakeProcess);
  await ready;
  return { server: instance!, printed };
};

describe("journey: the browser version without and with its launch key", () => {
  const SAME_ORIGIN = { origin: "http://localhost:80", "content-type": "application/json" };

  it("without the key: the session is refused with the notice, and no API answers, so no data or action is reached", async () => {
    const { server, printed } = await loadWebServer();
    try {
      // The address printed at start-up is the one that carries the key.
      expect(printed.join("")).toContain(`http://127.0.0.1:3999/#k=${LAUNCH_KEY}`);
      const projectsBefore = (await invoke("project:list")) as unknown[];

      for (const headers of [{}, { "x-forge-launch": "not-the-key" }, { "x-forge-launch": LAUNCH_KEY.slice(0, -1) }, { cookie: "forge_session=guessed" }]) {
        const session = await server.inject({ method: "GET", url: "/api/session", headers });
        expect(session.statusCode).toBe(401);
        expect(session.json().error).toMatch(/^Open Forge from the address printed when it started\./);
        expect(session.json().csrfToken).toBeUndefined();
        expect(session.headers["set-cookie"]).toBeUndefined();
      }

      // No part of the app is served: every page and file is the same small notice page instead.
      for (const url of ["/", "/index.html", "/assets/app-journey.js", "/favicon.png", "/projects/123", "/settings?tab=ai", "/no-such-file.js"]) {
        for (const headers of [{}, { cookie: "forge_session=guessed" }, { "x-forge-launch": "not-the-key" }]) {
          const reply = await server.inject({ method: "GET", url, headers });
          expect({ url, status: reply.statusCode }).toEqual({ url, status: 401 });
          expect(String(reply.headers["content-type"])).toMatch(/^text\/html/);
          expect(reply.body).toContain(NOTICE);
          expect(reply.body).not.toContain("data-journey=app-shell");
          expect(reply.body).not.toContain("app-bundle-marker");
          expect(reply.body).not.toMatch(/<script[^>]*\bsrc=|<link\b|\/assets\//i);
          expect(reply.body.length).toBeLessThan(4096);
          expect(reply.headers["cache-control"]).toBe("no-store");
          expect(reply.headers["set-cookie"]).toBeUndefined();
        }
      }

      // Every API, however it is asked for, is refused before a handler runs.
      const attempts = [
        { status: 401, method: "POST", url: "/api/ipc/project:create", headers: SAME_ORIGIN, payload: { args: ["Smuggled"] } },
        { status: 401, method: "POST", url: "/api/ipc/project:list", headers: { ...SAME_ORIGIN, "x-forge-launch": LAUNCH_KEY }, payload: { args: [] } },
        // An encoded path is refused as encoded, before its session is even looked at.
        { status: 400, method: "POST", url: "/%61pi/ipc/project:list", headers: SAME_ORIGIN, payload: { args: [] } },
        { status: 401, method: "GET", url: "/api/health" },
        { status: 401, method: "GET", url: "/api/events", headers: { "sec-fetch-site": "same-origin" } },
        { status: 401, method: "GET", url: `/api/download?path=${encodeURIComponent(path.join(mockUserDataDir, "config.json"))}` },
        { status: 401, method: "GET", url: "/media/anything.png", headers: { "sec-fetch-site": "same-origin" } },
      ];
      for (const { status, ...attempt } of attempts) {
        const reply = await server.inject(attempt);
        expect({ url: attempt.url, status: reply.statusCode }).toEqual({ url: attempt.url, status });
        expect(reply.body).not.toContain('"ok":true');
      }
      expect(await invoke("project:list")).toEqual(projectsBefore);
    } finally {
      await server.close();
    }
  });

  it("the notice page hands the address's key to the server and reloads, and runs nothing else", async () => {
    const { server } = await loadWebServer();
    try {
      const page = await server.inject({ method: "GET", url: "/" });
      const scripts = [...page.body.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1]);
      expect(scripts).toHaveLength(1);
      // Only that one script may run, and it may talk only to this server.
      const csp = String(page.headers["content-security-policy"]);
      const hash = require("node:crypto").createHash("sha256").update(scripts[0]).digest("base64");
      expect(csp).toContain(`script-src 'sha256-${hash}'`);
      expect(csp).toMatch(/default-src 'none'/);
      expect(csp).toMatch(/connect-src 'self'/);

      // Run it as the browser would, opened from the printed address.
      const calls: { url: string; headers: Record<string, string> }[] = [];
      const replaced: string[] = [];
      let reloaded = 0;
      const browser = (hash: string, sessionStatus: number) => {
        calls.length = 0; replaced.length = 0; reloaded = 0;
        const location = { hash, pathname: "/projects/7", search: "?tab=report", reload: () => (reloaded += 1) };
        const history = { replaceState: (_s: unknown, _t: string, url: string) => replaced.push(url) };
        const fetchSession = async (url: string, init: { headers?: Record<string, string> }) => {
          calls.push({ url, headers: init.headers ?? {} });
          return { ok: sessionStatus === 200, status: sessionStatus };
        };
        return new Function("location", "history", "fetch", "URLSearchParams", scripts[0])(location, history, fetchSession, URLSearchParams);
      };
      browser(`#k=${LAUNCH_KEY}&view=2`, 200);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(calls).toEqual([{ url: "/api/session", headers: { "X-Forge-Launch": LAUNCH_KEY } }]);
      expect(replaced).toEqual(["/projects/7?tab=report#view=2"]); // the key leaves the address bar
      expect(reloaded).toBe(1);
      browser(`#k=not-the-key`, 401);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(reloaded).toBe(0); // a wrong key leaves the notice up
      browser("", 401);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(calls).toEqual([]); // no key, nothing sent
    } finally {
      await server.close();
    }
  });

  /** Runs the notice page's one script in a fake browser tab at /projects/7?tab=report with the given fragment. */
  const noticeTab = (script: string, hash: string, session: (key: string) => number | Error) => {
    const tab = {
      calls: [] as { url: string; headers: Record<string, string> }[],
      replaced: [] as string[],
      reloaded: 0,
      listeners: new Map<string, (() => void)[]>(),
      location: { hash, pathname: "/projects/7", search: "?tab=report", reload: () => (tab.reloaded += 1) },
      /** The person pastes an address that differs only in its fragment: no reload, just the event. */
      pasteFragment: async (next: string) => {
        tab.location.hash = next;
        for (const listener of tab.listeners.get("hashchange") ?? []) listener();
        await new Promise((resolve) => setTimeout(resolve, 0));
      },
    };
    const history = {
      replaceState: (_state: unknown, _title: string, url: string) => {
        tab.replaced.push(url);
        const at = url.indexOf("#");
        tab.location.hash = at >= 0 ? url.slice(at) : "";
      },
    };
    const fetchSession = async (url: string, init: { headers?: Record<string, string> }) => {
      tab.calls.push({ url, headers: init.headers ?? {} });
      const answer = session(init.headers?.["X-Forge-Launch"] ?? "");
      if (answer instanceof Error) throw answer;
      return { ok: answer === 200, status: answer };
    };
    const addEventListener = (type: string, listener: () => void) => tab.listeners.set(type, [...(tab.listeners.get(type) ?? []), listener]);
    new Function("location", "history", "fetch", "URLSearchParams", "addEventListener", script)(tab.location, history, fetchSession, URLSearchParams, addEventListener);
    return tab;
  };
  const noticeScript = async (server: Awaited<ReturnType<typeof loadWebServer>>["server"]) => {
    const page = await server.inject({ method: "GET", url: "/" });
    const scripts = [...page.body.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1]);
    expect(scripts).toHaveLength(1);
    const hash = require("node:crypto").createHash("sha256").update(scripts[0]).digest("base64");
    expect(String(page.headers["content-security-policy"])).toContain(`script-src 'sha256-${hash}'`);
    return scripts[0];
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("a key pasted into a notice page that is already open is picked up, traded for the session, and the page reloads", async () => {
    const { server } = await loadWebServer();
    try {
      const script = await noticeScript(server);
      // Opened without the key: nothing is sent.
      const tab = noticeTab(script, "", (key) => (key === LAUNCH_KEY ? 200 : 401));
      await settle();
      expect(tab.calls).toEqual([]);
      // A fragment without the key changes nothing either.
      await tab.pasteFragment("#view=2");
      expect(tab.calls).toEqual([]);
      // The printed address pasted into the same tab: only the fragment changes.
      await tab.pasteFragment(`#k=${LAUNCH_KEY}&view=2`);
      expect(tab.calls).toEqual([{ url: "/api/session", headers: { "X-Forge-Launch": LAUNCH_KEY } }]);
      expect(tab.replaced).toEqual(["/projects/7?tab=report#view=2"]);
      expect(tab.reloaded).toBe(1);
    } finally {
      await server.close();
    }
  });

  it("the key stays in the address until the session is given: a refused key or a failed request leaves it there", async () => {
    const { server } = await loadWebServer();
    try {
      const script = await noticeScript(server);
      for (const answer of [401, new TypeError("Failed to fetch")]) {
        const tab = noticeTab(script, `#k=${LAUNCH_KEY}&view=2`, () => answer);
        await settle();
        expect(tab.calls).toHaveLength(1);
        expect(tab.replaced).toEqual([]);
        expect(tab.location.hash).toBe(`#k=${LAUNCH_KEY}&view=2`);
        expect(tab.reloaded).toBe(0);
      }
      // Given the session, the key leaves the address before the reload.
      const tab = noticeTab(script, `#k=${LAUNCH_KEY}`, () => 200);
      await settle();
      expect(tab.replaced).toEqual(["/projects/7?tab=report"]);
      expect(tab.location.hash).toBe("");
      expect(tab.reloaded).toBe(1);
    } finally {
      await server.close();
    }
  });

  it("the session route reached through an encoded path is refused as encoded, even with the key", async () => {
    const { server } = await loadWebServer();
    try {
      for (const url of ["/%61pi/session", "/api/%73ession", "/%61%70%69/session"]) {
        const reply = await server.inject({ method: "GET", url, headers: { "x-forge-launch": LAUNCH_KEY } });
        expect({ url, status: reply.statusCode }).toEqual({ url, status: 400 });
        expect(reply.headers["set-cookie"]).toBeUndefined();
        expect(reply.body).not.toContain("csrfToken");
      }
      // The plain path still works.
      const plain = await server.inject({ method: "GET", url: "/api/session", headers: { "x-forge-launch": LAUNCH_KEY } });
      expect(plain.statusCode).toBe(200);
    } finally {
      await server.close();
    }
  });

  // QA-027 (open, QA_FINDINGS.md): the web shim sends every call as JSON, which
  // turns a video's ArrayBuffer into {}, so a video saved from the browser
  // version is refused. This goes through the shim's own saveReportVideo and
  // the real server, carrying whatever body the shim builds, so a fix in either
  // (a binary body, a form upload, a new route) makes it pass. Pinned with
  // it.failing: it fails while the finding is open, and the suite goes red once
  // it is fixed, so the entry must then be marked fixed and this made an it.
  it.failing("QA-027: a video saved from the browser version arrives with its bytes and is stored", async () => {
    const { server } = await loadWebServer();
    try {
      const project = await newProject(IDEAS.hardware);
      const job = createJob(db!, project.id, STAGES);
      const forge = loadWebShim(server);
      const video = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4]).buffer;
      const saved = await forge.saveReportVideo({
        projectId: project.id,
        jobId: job.id,
        label: "Simulation timelapse",
        mime: "video/webm",
        data: video,
      });
      expect(fs.readFileSync(saved.filePath)).toEqual(Buffer.from(video));
    } finally {
      await server.close();
    }
  });

  it("with the key: the session is given, and the app's API works on the real handlers", async () => {
    const { server } = await loadWebServer();
    try {
      const session = await server.inject({ method: "GET", url: "/api/session", headers: { "x-forge-launch": LAUNCH_KEY } });
      expect(session.statusCode).toBe(200);
      const { ok, csrfToken } = session.json();
      expect(ok).toBe(true);
      expect(typeof csrfToken).toBe("string");
      const cookie = String(session.headers["set-cookie"]);
      expect(cookie).toMatch(/^forge_session=[^;]+; Path=\/; HttpOnly; SameSite=Strict$/);
      const sessionCookie = cookie.split(";")[0];
      const headers = { ...SAME_ORIGIN, cookie: sessionCookie, "x-forge-csrf": csrfToken };

      const created = await server.inject({ method: "POST", url: "/api/ipc/project:create", headers, payload: { args: ["Web kettle"] } });
      expect(created.statusCode).toBe(200);
      expect(created.json()).toMatchObject({ ok: true, result: { name: "Web kettle" } });
      const listed = await server.inject({ method: "POST", url: "/api/ipc/project:list", headers, payload: { args: [] } });
      expect(listed.json().result.map((project: { name: string }) => project.name)).toContain("Web kettle");
      expect((await invoke("project:list")) as { id: string }[]).toEqual(expect.arrayContaining([expect.objectContaining({ id: created.json().result.id })]));

      const health = await server.inject({ method: "GET", url: "/api/health", headers: { cookie: sessionCookie, "x-forge-csrf": csrfToken } });
      expect(health.statusCode).toBe(200);
      expect(health.json()).toMatchObject({ ok: true, ipcHandlers: mockHandlers.size });

      // With the session, the app itself is served: its shell, its code, and the shell for its own paths.
      for (const [url, body] of [["/", APP_SHELL], ["/assets/app-journey.js", APP_BUNDLE], ["/projects/123", APP_SHELL]]) {
        const page = await server.inject({ method: "GET", url, headers: { cookie: sessionCookie } });
        expect({ url, status: page.statusCode }).toEqual({ url, status: 200 });
        expect(page.body).toBe(body);
      }

      // A reload has no key left in the address; the cookie alone renews the request token.
      const renewed = await server.inject({ method: "GET", url: "/api/session", headers: { cookie: sessionCookie } });
      expect(renewed.statusCode).toBe(200);
      // The session is not a pass for cross-site requests: the request token is still needed.
      const noToken = await server.inject({ method: "POST", url: "/api/ipc/project:list", headers: { ...SAME_ORIGIN, cookie: sessionCookie }, payload: { args: [] } });
      expect(noToken.statusCode).toBe(403);
    } finally {
      await server.close();
    }
  });
});
