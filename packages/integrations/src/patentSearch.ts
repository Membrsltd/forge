export type PatentSearchConfig = {
  apiKey: string;
  baseUrl: string;
};

export type PatentSearchResult = {
  id: string;
  title: string;
  snippet: string;
  url?: string;
  score: number;
};

export const createPatentSearchClient = (config: PatentSearchConfig) => {
  const search = async (query: string): Promise<PatentSearchResult[]> => {
    const response = await fetch(`${config.baseUrl}/search`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ query }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Patent search error: ${response.status} ${errorText}`);
    }

    const data = (await response.json()) as {
      results?: {
        id: string;
        title: string;
        snippet?: string;
        url?: string;
        score?: number;
      }[];
    };

    return (data.results ?? []).map((item) => ({
      id: item.id,
      title: item.title,
      snippet: item.snippet ?? "",
      url: item.url,
      score: item.score ?? 0,
    }));
  };

  return { search };
};
