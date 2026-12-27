import type { EmbeddingProvider } from "./data/faq.js";

const embeddingModel = "gemini-embedding-2";

export const embedWithGemini: EmbeddingProvider = async (text) => {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY is required for approved knowledge retrieval.");

  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${embeddingModel}:embedContent`, {
    method: "POST",
    headers: {
      "x-goog-api-key": apiKey,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      model: `models/${embeddingModel}`,
      content: { parts: [{ text }] }
    })
  });
  const data = await response.json() as {
    embedding?: { values?: number[] };
    error?: { message?: string };
  };
  if (!response.ok) {
    throw new Error(data.error?.message || `Gemini embeddings request failed (${response.status}).`);
  }
  if (!data.embedding?.values?.length) {
    throw new Error("Gemini embeddings response did not contain an embedding.");
  }
  return data.embedding.values;
};
