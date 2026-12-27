# Flarexo Voice Brain POC

A browser-based Hindi-default delivery-coordination voice agent with Gujarati and Marathi support, using Gemini Live over WebSockets.

## What this POC includes

- Browser microphone + speaker conversation.
- Gemini Live speech-to-speech model (`gemini-3.8-live`).
- Soft female voice preset (`Achernar`) with Hindi-first, feminine conversational phrasing.
- Runtime semantic retrieval from the backend's approved product knowledge using Gemini embeddings before answering product questions.
- Server-minted short-lived client secret. The permanent API key stays on the server.
- Server-executed, allow-listed business tools.
- The 27 customer rows imported from the provided roster, retaining only customer name, customer number, and client address.
- Approved product FAQ, delivery-address confirmation/updates and call outcomes.
- A small internal test UI with a call transcript/event log.

## Prerequisites

- Node.js 20.19+ or 22.12+ recommended.
- npm.
- A Gemini API key with Gemini Live API access and billing enabled.
- Chrome or Edge recommended for the first browser test.
- Microphone permission. `localhost` is treated as a secure context by modern browsers.

## Setup

1. Extract this project.
2. Open a terminal in the project root.
3. Install dependencies:

   ```bash
   npm install
   ```

4. Copy `.env.example` to `.env`.
5. Put your API key in `.env`:

   ```env
   GEMINI_API_KEY=your-gemini-api-key
   GEMINI_LIVE_MODEL=gemini-3.8-live
   PORT=3001
   CLIENT_ORIGIN=http://localhost:5173
   ```

6. Start both the backend and frontend:

   ```bash
   npm run dev
   ```

7. Open:

   `http://localhost:5173`

8. Select a customer from the imported roster and click **Start voice test**. Allow microphone access.
9. The backend validates the selected roster entry and adds its name and saved address to the session context. The agent opens in Hindi by asking whether it is speaking with the selected name, then listens. It should respond to what you actually say, handle questions or interruptions before continuing, and avoid repeating a canned introduction. It reads the saved address and asks whether delivery should go there; it can follow you into Gujarati or Marathi.

## Customer roster

The customer selector loads the imported rows from the backend. Each row keeps only the customer name, customer number, and client address from the provided PDF; other sales/agent/vendor columns are not imported. The customer number stays server-side and is not read aloud or requested during the simulated conversation.

The roster includes repeated `9999999999` values. These should be treated as placeholders and must be validated before any real dialing. This POC does not place calls.

## Test conversation

Try these scenarios:

1. Start a call and answer the Hindi name check. The agent should wait before discussing delivery.
2. Instead of confirming the name immediately, ask who is calling or say you are busy. The agent should answer that turn naturally without rushing into the address flow.
3. Say you are the wrong person or that it is the wrong number. The agent should not disclose the customer's address or product details.
4. Confirm the saved delivery address when the agent reads it back. It should record the confirmation.
5. Request an address change, provide the corrected address, and explicitly approve the read-back.
6. Ask why the extinguisher is complimentary with the ICICI Lombard purchase. The agent should retrieve the approved answer and not invent any additional reason or benefit.
7. Ask for an insurance claim decision. The agent must say this is outside its scope.
8. Say you want a human representative or refuse the delivery.

## Project structure

```text
flarexo-voice-brain-poc/
├── client/
│   ├── index.html
│   ├── package.json
│   ├── vite.config.ts
│   └── src/
│       ├── App.tsx
│       ├── main.tsx
│       └── styles.css
├── server/
│   ├── package.json
│   ├── tsconfig.json
│   └── src/
│       ├── index.ts
│       ├── agent.ts
│       ├── gemini-embeddings.ts
│       ├── tools.ts
│       └── data/
│           ├── customers.ts
│           └── faq.ts
├── .env.example
└── package.json
```

## Important implementation notes

- The browser receives only a short-lived ephemeral credential. The permanent Gemini API key remains in the backend `.env`.
- The selected customer's name and saved address are loaded by the backend for each voice session, so the model does not need to call a lookup tool or ask the customer to repeat the address. The agent reads the address and asks for explicit delivery confirmation; it only saves a corrected address after the customer approves its read-back.
- The browser forwards model function-call requests to `/api/tools/execute`. The server validates the tool name and arguments, looks up the imported local customer record, semantically retrieves approved product knowledge at request time, and runs the business operation. The FAQ corpus is currently local POC data; a production CRM or document store still needs to be connected.
- FAQ ranking and business tools depend on an embedding-provider interface, while `gemini-embeddings.ts` contains the Gemini-specific adapter. Replace that adapter to change embedding providers without rewriting FAQ or business rules.
- This is a local POC, not a production deployment. The tool endpoint has no user authentication and the mock data is held in memory.
- For production, move tools to authenticated server-side control/sideband execution, add authorization, rate limits, durable database transactions, audit logs and monitoring.
- Do not connect this POC to real customer calls. Before telephony or outbound deployment, validate Indian telecom requirements, customer consent, DND/time-window rules, opt-out handling, required disclosures and recording/transcript consent with qualified compliance counsel and the chosen carrier.
- This browser POC is not a telephone/SIM integration. SIP/telephony comes after the conversational brain passes testing.

## Troubleshooting

### `GEMINI_API_KEY is not configured`
Check that `.env` exists in the project root and that the key is valid. Restart `npm run dev` after changing it.

### Microphone permission fails
Use `http://localhost:5173`, allow microphone permission in the browser, and check that another app is not exclusively using the microphone.

### Realtime API returns 401 or 403
Check API key, project permissions, billing and Realtime API access.

### Browser connects but no audio plays
Click the page once, check output volume, and ensure the browser tab is not muted.

### Model answers in the wrong language
Hindi is the default. Speak in Gujarati or Marathi, or ask the agent to switch, to test those language variants.

## Next engineering milestone

Once the POC passes bilingual conversation and tool tests:
1. Add a proper server-side sideband tool executor.
2. Add a database instead of in-memory mock state.
3. Add a SIP/telephony proof of connectivity.
4. Add authentication and an internal admin dashboard.
# outbound_customer_care
