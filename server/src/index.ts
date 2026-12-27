import "dotenv/config";
import express from "express";
import cors from "cors";
import { createAgentInstructions } from "./agent.js";
import { customers } from "./data/customers.js";
import { embedWithGemini } from "./gemini-embeddings.js";
import { executeTool, getPocState } from "./tools.js";

const app = express();
const port = Number(process.env.PORT || 3001);
const clientOrigin = process.env.CLIENT_ORIGIN || "http://localhost:5173";

app.use(cors({ origin: clientOrigin }));
app.use(express.json({ limit: "32kb" }));

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, service: "flarexo-voice-brain-poc", model: process.env.GEMINI_LIVE_MODEL || "gemini-3.8-live" });
});

app.get("/api/demo/customers", (_req, res) => {
  res.json({
    customers: customers.map(({ id, name }) => ({ id, name }))
  });
});

app.get("/api/demo/state", (_req, res) => {
  res.json(getPocState());
});

app.post("/api/realtime/session", async (req, res) => {
  const customerId = req.body?.customer_id;
  if (typeof customerId !== "string" || customerId.trim().length === 0) {
    res.status(400).json({ error: "A selected customer_id is required to start the session." });
    return;
  }
  const customer = customers.find((item) => item.id === customerId);
  if (!customer) {
    res.status(404).json({ error: "The selected customer was not found in the POC roster." });
    return;
  }
  const instructions = createAgentInstructions(
    customer.name,
    customer.confirmedAddress ?? customer.address
  );

  const apiKey = process.env.GEMINI_API_KEY;
  const model = process.env.GEMINI_LIVE_MODEL || "gemini-3.8-live";
  if (!apiKey) {
    res.status(500).json({ error: "GEMINI_API_KEY is not configured in the project root .env file." });
    return;
  }

  try {
    const now = Date.now();
    const response = await fetch("https://generativelanguage.googleapis.com/v1beta/auth_tokens", {
      method: "POST",
      headers: {
        "x-goog-api-key": apiKey,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        uses: 1,
        expireTime: new Date(now + 30 * 60 * 1000).toISOString(),
        newSessionExpireTime: new Date(now + 60 * 1000).toISOString(),
        bidiGenerateContentSetup: {
          model: `models/${model}`,
          generationConfig: {
            responseModalities: ["AUDIO"],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: "Achernar" }
              },
              languageCode: "hi-IN"
            }
          },
          systemInstruction: { parts: [{ text: instructions }] }
        }
      })
    });

    const data = await response.json() as { name?: string; expireTime?: string; error?: { message?: string } };
    if (!response.ok) {
      res.status(response.status).json({ error: data.error?.message || "Gemini could not create a Live session token." });
      return;
    }
    if (!data.name) {
      res.status(502).json({ error: "Gemini response did not contain an ephemeral token." });
      return;
    }
    res.setHeader("Cache-Control", "no-store");
    res.json({ value: data.name, expires_at: data.expireTime, model, instructions });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unexpected session error";
    res.status(500).json({ error: message });
  }
});

app.post("/api/tools/execute", async (req, res) => {
  const { name, arguments: args } = req.body ?? {};
  if (typeof name !== "string" || !args || typeof args !== "object" || Array.isArray(args)) {
    res.status(400).json({ error: "A tool name and JSON arguments object are required." });
    return;
  }

  try {
    const result = await executeTool({ name, arguments: args as Record<string, unknown> }, { embedText: embedWithGemini });
    res.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Tool execution failed";
    res.status(400).json({ ok: false, error: message });
  }
});

app.listen(port, () => {
  console.log(`Flarexo Voice Brain API listening on http://localhost:${port}`);
});
