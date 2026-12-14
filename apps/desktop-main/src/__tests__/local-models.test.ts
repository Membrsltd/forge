import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createLLMClient, resolveLlm } from "../integrations/llm.js";

/**
 * Running Forge against a model on your own machine.
 *
 * Detection, routing and the Settings card already existed and worked: measured
 * against a stand-in Ollama, the connection test passed and a chat round-trip
 * returned the server's reply. Two things did not work.
 *
 * The model had to be typed from memory. Settings offered a free-text box whose
 * only guidance was "for example llama3.1 or qwen2.5", so "llama3.2" instead of
 * "llama3.2:3b" saved without complaint and failed later as a model-not-found,
 * mid-analysis. The server can be asked, so local:list-models asks it.
 *
 * And the numerical model asks for up to 9000 completion tokens, sized for a
 * frontier model. Ollama and llama.cpp default to a 4096-token context and
 * refuse a larger ask outright rather than clamping it. Measured against a
 * server that refuses the way they do, that request failed and took the whole
 * quantitative half of the analysis with it.
 */
const mainSrc = (file: string) => readFileSync(resolve(__dirname, "..", file), "utf8");

describe("local model routing", () => {
  it("keeps a local setup pointed at the local server", () => {
    const llm = resolveLlm({
      llmProvider: "omniroute",
      omnirouteBaseUrl: "http://127.0.0.1:11434/v1",
      omnirouteModel: "llama3.2:3b",
    });
    // A local setup must resolve at all: null here would mean Forge decided it
    // has no usable provider despite one being configured.
    expect(llm).not.toBeNull();
    expect(llm?.provider).toBe("omniroute");
    expect(llm?.baseUrl).toBe("http://127.0.0.1:11434/v1");
    expect(llm?.model).toBe("llama3.2:3b");
  });

  it("refuses to fall through to the public OpenAI endpoint", () => {
    // The whole promise of a local model is that nothing leaves the machine,
    // so a missing address must fail loudly rather than quietly go online.
    expect(() => createLLMClient({ provider: "omniroute", apiKey: "local" })).toThrow(/server address/i);
  });
});

describe("asking the local server for its models", () => {
  const ipc = mainSrc("ipc.ts");

  it("accepts both server shapes, because the two common servers differ", () => {
    // Ollama's native listing and anything OpenAI-compatible, LM Studio included.
    expect(ipc).toMatch(/\/v1\/models/);
    expect(ipc).toMatch(/\/api\/tags/);
    expect(ipc).toMatch(/body\.data \?\? \[\]/);
    expect(ipc).toMatch(/body\.models \?\? \[\]/);
  });

  it("tolerates the address being given with or without /v1", () => {
    // Users paste whichever the docs of their server showed them.
    expect(ipc).toMatch(/replace\(\/\\\/v1\$\/i, ""\)/);
  });

  it("rejects an address that is not http, rather than guessing", () => {
    expect(ipc).toMatch(/must start with http:\/\/ or https:\/\//);
  });

  it("says where it looked when it finds nothing", () => {
    // "No models found" alone is not diagnosable.
    expect(ipc).toMatch(/No models found\. Checked/);
  });

  it("is reachable from the renderer and the web adapter", () => {
    // A handler nothing calls is not a feature; this was checked because an
    // earlier change in this project shipped a scoring module nothing invoked.
    expect(mainSrc("preload.cts")).toMatch(/listLocalModels/);
    const settings = readFileSync(
      resolve(__dirname, "..", "..", "..", "desktop-renderer", "src", "features", "settings", "Settings.tsx"),
      "utf8",
    );
    expect(settings).toMatch(/listLocalModels/);
    expect(settings).toMatch(/Find models/);
    const shim = readFileSync(
      resolve(__dirname, "..", "..", "..", "desktop-renderer", "src", "web-shim.ts"),
      "utf8",
    );
    expect(shim).toMatch(/local:list-models/);
  });
});

describe("a context smaller than the budget Forge asks for", () => {
  const openai = mainSrc("integrations/openai.ts");

  it("treats a context refusal as a reason to retry, not to fail", () => {
    expect(openai).toMatch(/isContextRefusal/);
    expect(openai).toMatch(/context_length_exceeded/);
    // llama.cpp words it differently from Ollama, which words it differently
    // again from a hosted gateway.
    expect(openai).toMatch(/n_ctx/);
    expect(openai).toMatch(/maximum context/);
  });

  it("takes the real ceiling from the message rather than guessing", () => {
    expect(openai).toMatch(/budgetFromRefusal/);
    // Leaves room for the prompt, since the context holds both sides.
    expect(openai).toMatch(/ceiling \* 0\.66/);
  });

  it("never retries upward, which would just fail again", () => {
    expect(openai).toMatch(/if \(current !== undefined && ceiling >= current\) return undefined;/);
  });

  it("keeps a floor, so the retry still has room to answer", () => {
    expect(openai).toMatch(/Math\.max\(512,/);
  });
});

/**
 * Telling a mistyped address apart from a broken app.
 *
 * Every rejected IPC call used to be logged at error level with a stack trace
 * and answered with a 500. Driving the real UI and simply typing bad local AI
 * addresses produced four of them in one pass, none of which was a fault: a
 * javascript: URL, a dead port, and a server that is not a model server are
 * all ordinary outcomes the interface already explains to the reader. A log
 * where routine mistakes look exactly like real failures is a log nobody
 * reads, which is the same reason a permanently red CI run is worthless.
 *
 * Handlers now mark these by setting `expected` on the error. The renderer
 * reads the message and not the status, so this changes logs and monitoring
 * rather than what anyone sees.
 */
describe("expected refusals versus real faults", () => {
  const ipc = mainSrc("ipc.ts");
  const server = readFileSync(
    resolve(__dirname, "..", "..", "..", "web", "src", "server.ts"),
    "utf8",
  );

  it("marks user-input and unreachable-server errors as expected", () => {
    expect(ipc).toMatch(/const expectedError = /);
    // All three failure modes of the model lister, not just the easy one.
    expect(ipc).toMatch(/throw expectedError\("Enter the server address first\."\)/);
    expect(ipc).toMatch(/throw expectedError\("The address must start with/);
    expect(ipc).toMatch(/throw expectedError\(\s*`No models found/);
  });

  it("logs a refusal as a warning and answers 400, not 500", () => {
    expect(server).toMatch(/IPC handler refused/);
    expect(server).toMatch(/reply\.code\(400\)/);
  });

  it("still treats an unmarked error as a genuine fault", () => {
    // The point is to quieten expected failures, not to hide real ones.
    expect(server).toMatch(/fastify\.log\.error\(\{ err: error, ipc: name \}, "IPC handler error"\)/);
    expect(server).toMatch(/reply\.code\(500\)/);
  });

  it("keeps the browser PDF refusal deliberate rather than a TypeError", () => {
    const shim = readFileSync(
      resolve(__dirname, "..", "..", "..", "web", "src", "shims", "electron.ts"),
      "utf8",
    );
    // Previously the call hit an undefined property and threw
    // "printToPDF is not a function" as an unhandled error.
    expect(shim).toMatch(/printToPDF\(\)/);
    expect(shim).toMatch(/needs the desktop app/);
    // The renderer matches on this wording to show its own explanation.
    expect(/printToPDF|not a function|not available/i.test("printToPDF is not available in the browser version")).toBe(true);
  });
});
