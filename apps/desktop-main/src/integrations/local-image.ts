import { readErrorBody, readJson, requestWithRetry } from "./http.js";

export type LocalImageConfig = {
  baseUrl?: string;
  timeoutMs?: number;
  retries?: number;
  signal?: AbortSignal;
};

const normalizeBaseUrl = (value?: string) => {
  const raw = value?.trim();
  if (!raw) {
    return "http://127.0.0.1:7860";
  }
  return raw.endsWith("/") ? raw.slice(0, -1) : raw;
};

const parseSize = (size?: "1024x1024" | "512x512") => {
  if (size === "512x512") {
    return { width: 512, height: 512 };
  }
  return { width: 1024, height: 1024 };
};

const stripBase64Prefix = (value: string) => {
  const commaIndex = value.indexOf(",");
  if (commaIndex === -1) {
    return value;
  }
  return value.slice(commaIndex + 1);
};

export const createLocalImageClient = (config: LocalImageConfig) => {
  const baseUrl = normalizeBaseUrl(config.baseUrl);
  const timeoutMs = config.timeoutMs ?? 120000;
  const retries = config.retries ?? 1;
  const negativePrompt =
    "text, watermark, logo, diagram, schematic, blueprint, line art, low quality, lowres, blurry";

  const generateImage = async (
    prompt: string,
    options?: { size?: "1024x1024" | "512x512"; signal?: AbortSignal }
  ) => {
    const { width, height } = parseSize(options?.size);
    const payload = {
      prompt,
      negative_prompt: negativePrompt,
      steps: 28,
      sampler_name: "DPM++ 2M Karras",
      cfg_scale: 6.5,
      width,
      height,
      batch_size: 1,
    };

    const response = await requestWithRetry(
      `${baseUrl}/sdapi/v1/txt2img`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      },
      {
        timeoutMs,
        retries,
        signal: options?.signal ?? config.signal,
      }
    );

    if (!response.ok) {
      const errorText = await readErrorBody(response, []);
      throw new Error(`Local image error: ${response.status} ${errorText}`);
    }

    const data = await readJson<{ images?: string[] }>(response, "Local image server");
    const image = data.images?.[0];
    if (!image) {
      throw new Error("Local image response missing images.");
    }

    return {
      buffer: Buffer.from(stripBase64Prefix(image), "base64"),
      mime: "image/png",
    };
  };

  return { generateImage };
};
