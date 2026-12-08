export type OpenAIConfig = {
  apiKey: string;
  model?: string;
  baseUrl?: string;
};

type ChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

export const createOpenAIClient = (config: OpenAIConfig) => {
  const baseUrl = config.baseUrl ?? "https://api.openai.com/v1";
  const model = config.model ?? "gpt-4o-mini";

  const request = async (path: string, body: unknown) => {
    const response = await fetch(`${baseUrl}${path}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`OpenAI error: ${response.status} ${errorText}`);
    }

    return response.json() as Promise<unknown>;
  };

  const chat = async (messages: ChatMessage[]) => {
    const payload = {
      model,
      messages,
      temperature: 0.2,
    };
    const response = (await request("/chat/completions", payload)) as {
      choices?: { message?: { content?: string } }[];
    };
    const content = response.choices?.[0]?.message?.content;
    if (!content) {
      throw new Error("OpenAI response missing content");
    }
    return content.trim();
  };

  return { chat };
};
