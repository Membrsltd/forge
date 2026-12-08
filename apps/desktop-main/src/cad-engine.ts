import { createLLMClient, resolveLlm, type LLMResolution } from "./integrations/llm.js";
import { loadConfig } from "./env.js";
import type { CadSummary, ParsedIdeaInput } from "./db.js";

type CadProvider = "primitive" | "text-to-cad" | "trellis-2" | "disabled";

const inferPrimitive = (parsed: ParsedIdeaInput) => {
  const text = [parsed.title, parsed.summary, ...(parsed.constraints ?? [])]
    .join(" ")
    .toLowerCase();
  if (/(cylinder|tube|pipe|bottle|rod|column)/.test(text)) {
    return "cylinder";
  }
  if (/(sphere|ball|dome|orb|bubble)/.test(text)) {
    return "sphere";
  }
  if (/(panel|plate|sheet|screen|slab)/.test(text)) {
    return "plate";
  }
  return "box";
};

const parseDimensions = (parsed: ParsedIdeaInput) => {
  const fallback = { width: 100, height: 60, depth: 40, unit: "mm" };
  const text = [parsed.summary, ...(parsed.constraints ?? [])].join(" ");
  const regex = /(\d+(?:\.\d+)?)\s*(mm|cm|m)/gi;
  const values: number[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text))) {
    const raw = Number.parseFloat(match[1]);
    const unit = match[2].toLowerCase();
    if (Number.isNaN(raw)) {
      continue;
    }
    const scale = unit === "m" ? 1000 : unit === "cm" ? 10 : 1;
    values.push(raw * scale);
  }
  if (values.length === 0) {
    return fallback;
  }
  const clamp = (value: number) =>
    Math.max(20, Math.min(500, Math.round(value)));
  if (values.length === 1) {
    const size = clamp(values[0]);
    return { width: size, height: size, depth: size, unit: "mm" };
  }
  if (values.length === 2) {
    const width = clamp(values[0]);
    const height = clamp(values[1]);
    const depth = clamp((width + height) / 2);
    return { width, height, depth, unit: "mm" };
  }
  return {
    width: clamp(values[0]),
    height: clamp(values[1]),
    depth: clamp(values[2]),
    unit: "mm",
  };
};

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
