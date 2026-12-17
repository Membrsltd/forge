import { createLLMClient, resolveLlm, type LLMResolution } from "./integrations/llm.js";
import { loadConfig } from "./env.js";
import type { CadSummary, ParsedIdeaInput } from "./db.js";
import { inferPrimitive, parseDimensions } from "./cad-shape.js";

type CadProvider = "primitive" | "text-to-cad" | "trellis-2" | "disabled";

const buildPrimitiveCad = (parsed: ParsedIdeaInput): CadSummary => {
  const primitive = inferPrimitive(parsed);
  const dimensions = parseDimensions(parsed);
  return {
    summary: `Generated a primitive ${primitive} model placeholder. Export blueprint and STL to continue CAD work.`,
    outputs: ["Blueprint (SVG)", `Prototype STL (${primitive})`],
    primitive,
    dimensions,
    engine: "primitive",
    engineLabel: "Primitive",
  };
};

const parseCadJson = (response: string) => {
  let parsedJson = response;
  const firstBrace = response.indexOf("{");
  const lastBrace = response.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
    parsedJson = response.slice(firstBrace, lastBrace + 1);
  }
  try {
    return JSON.parse(parsedJson) as {
      summary?: string;
      outputs?: string[];
      notes?: string[];
      primitive?: CadSummary["primitive"];
      dimensions?: CadSummary["dimensions"];
    };
  } catch {
    return null;
  }
};

const buildTextCad = async (
  parsed: ParsedIdeaInput,
  llm: LLMResolution,
  signal?: AbortSignal
): Promise<CadSummary> => {
  const primitive = inferPrimitive(parsed);
  const dimensions = parseDimensions(parsed);
  const client = createLLMClient({
    provider: llm.provider,
    apiKey: llm.apiKey,
    model: llm.model,
    baseUrl: llm.baseUrl,
    signal,
  });
  const prompt = `You are drafting a text-to-CAD handoff. Return JSON only with keys: summary (string), outputs (string[]), notes (string[]), primitive (box|cylinder|sphere|plate), dimensions {width,height,depth,unit}.\n\nIdea: ${parsed.title}\nSummary: ${parsed.summary}\nConstraints: ${parsed.constraints.join(
    ", "
  )}\nAssumptions: ${parsed.assumptions.join(
    ", "
  )}\nTarget users: ${parsed.targetUsers.join(
    ", "
  )}\nEnvironment: ${parsed.environment.join(", ")}`;
  const response = await client.chat(
    [
      { role: "system", content: "Return only JSON." },
      { role: "user", content: prompt },
    ],
    { signal }
  );
  const parsedJson = parseCadJson(response);
  return {
    summary:
      parsedJson?.summary ??
      "Text-to-CAD handoff generated with AI. Review notes before exporting.",
    outputs: parsedJson?.outputs ?? ["Text-to-CAD prompt (JSON)", "Prototype STL"],
    notes: parsedJson?.notes ?? [],
    primitive: parsedJson?.primitive ?? primitive,
    dimensions: parsedJson?.dimensions ?? dimensions,
    engine: "text-to-cad",
    engineLabel: "Text-to-CAD (AI)",
  };
};

const buildTrellisCad = (parsed: ParsedIdeaInput, baseUrl?: string): CadSummary => {
  const primitive = inferPrimitive(parsed);
  const dimensions = parseDimensions(parsed);
  return {
    summary: baseUrl
      ? "Trellis 2 selected. Generate a mesh from the latest concept image using the Trellis converter."
      : "Trellis 2 selected, but no endpoint configured. Add a Trellis base URL to enable mesh conversion.",
    outputs: baseUrl
      ? ["Trellis 2 mesh (OBJ/GLB)", "Trellis 2 preview render"]
      : ["Configure Trellis 2 endpoint to enable mesh conversion"],
    primitive,
    dimensions,
    engine: "trellis-2",
    engineLabel: "Trellis 2 (Image-to-3D)",
  };
};

export const buildCadSummary = async (
  parsed: ParsedIdeaInput,
  options?: { signal?: AbortSignal }
): Promise<{ message: string; cadSummary: CadSummary }> => {
  const config = loadConfig();
  const provider = (config.useMockAgents
    ? "primitive"
    : config.cadProvider ?? "primitive") as CadProvider;

  if (provider === "disabled") {
    return {
      message: "CAD generation disabled.",
      cadSummary: {
        summary: "CAD generation disabled in configuration.",
        outputs: [],
        engine: "disabled",
        engineLabel: "Not run",
      },
    };
  }

  if (provider === "trellis-2") {
    const cadSummary = buildTrellisCad(parsed, config.trellisBaseUrl);
    return { message: "Trellis 2 CAD plan ready.", cadSummary };
  }

  const llm = resolveLlm(config);
  if (provider === "text-to-cad" && llm) {
    try {
      const cadSummary = await buildTextCad(parsed, llm, options?.signal);
      return { message: "Text-to-CAD plan generated.", cadSummary };
    } catch {
      const fallback = buildPrimitiveCad(parsed);
      return {
        message: "Text-to-CAD failed. Primitive CAD fallback used.",
        cadSummary: {
          ...fallback,
          engine: "primitive",
          engineLabel: "Primitive",
        },
      };
    }
  }

  const cadSummary = buildPrimitiveCad(parsed);
  return { message: "Primitive CAD plan generated.", cadSummary };
};
