import { useEffect, useRef, useState } from "react";

type Status = "idle" | "connecting" | "connected" | "ending" | "error";
type LogItem = { id: number; kind: "agent" | "customer" | "system" | "tool"; text: string; time: string };
type DemoCustomer = { id: string; name: string };

const customerBoundTools = new Set([
  "confirm_delivery_address",
  "update_delivery_address",
  "record_call_outcome",
  "request_human_followup"
]);
const supportedToolNames = new Set([
  ...customerBoundTools,
  "get_product_faq"
]);

function timeNow() {
  return new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export default function App() {
  const [customers, setCustomers] = useState<DemoCustomer[]>([]);
  const [customerId, setCustomerId] = useState("");
  const [status, setStatus] = useState<Status>("idle");
  const [logs, setLogs] = useState<LogItem[]>([]);
  const [muted, setMuted] = useState(false);
  const [error, setError] = useState("");
  const streamRef = useRef<MediaStream | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const activeSourcesRef = useRef(new Set<AudioBufferSourceNode>());
  const playbackTimeRef = useRef(0);
  const handledCalls = useRef(new Set<string>());
  const nextId = useRef(1);

  useEffect(() => {
    let active = true;
    void fetch("/api/demo/customers")
      .then(async (response) => {
        const data = await response.json() as { customers?: DemoCustomer[]; error?: string };
        if (!response.ok) throw new Error(data.error || "Could not load customer list.");
        return data.customers ?? [];
      })
      .then((loadedCustomers) => {
        if (!active) return;
        setCustomers(loadedCustomers);
        setCustomerId((current) =>
          loadedCustomers.some((customer) => customer.id === current)
            ? current
            : loadedCustomers[0]?.id ?? ""
        );
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Could not load customer list.");
      });
    return () => { active = false; };
  }, []);

  const addLog = (kind: LogItem["kind"], text: string) => {
    setLogs((items) => [...items, { id: nextId.current++, kind, text, time: timeNow() }]);
  };

  const cleanup = () => {
    for (const source of activeSourcesRef.current) source.stop();
    activeSourcesRef.current.clear();
    processorRef.current?.disconnect();
    socketRef.current?.close(1000, "Voice test ended");
    streamRef.current?.getTracks().forEach((track) => track.stop());
    void audioContextRef.current?.close();
    processorRef.current = null;
    socketRef.current = null;
    audioContextRef.current = null;
    playbackTimeRef.current = 0;
    streamRef.current = null;
    setMuted(false);
  };

  const executeTool = async (name: string, args: unknown, callId: string) => {
    if (handledCalls.current.has(callId)) return;
    handledCalls.current.add(callId);
    const toolName = name.includes(":") ? name.slice(name.lastIndexOf(":") + 1) : name;
    if (!supportedToolNames.has(toolName)) {
      addLog("system", `Ignored unsupported model tool request: ${name}`);
      return;
    }
    addLog("tool", `Running ${name}…`);
    try {
      const toolArguments = customerBoundTools.has(toolName) &&
        args !== null && typeof args === "object" && !Array.isArray(args)
        ? { ...args, customer_id: customerId }
        : args;
      const response = await fetch("/api/tools/execute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, arguments: toolArguments })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Tool execution failed");

      const socket = socketRef.current;
      if (!socket || socket.readyState !== WebSocket.OPEN) return;
      socket.send(JSON.stringify({
        toolResponse: {
          functionResponses: [{ name, id: callId, response: { result } }]
        }
      }));
      addLog("tool", `${name} completed`);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unknown tool error";
      addLog("system", `Tool error: ${message}`);
      const socket = socketRef.current;
      if (socket?.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({
          toolResponse: {
            functionResponses: [{ name, id: callId, response: { error: message } }]
          }
        }));
      }
    }
  };

  const playPcmAudio = (base64: string) => {
    const context = audioContextRef.current;
    if (!context) return;
    const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
    const samples = new Int16Array(bytes.buffer);
    const buffer = context.createBuffer(1, samples.length, 24000);
    const channel = buffer.getChannelData(0);
    for (let index = 0; index < samples.length; index += 1) {
      channel[index] = samples[index] / 32768;
    }
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    activeSourcesRef.current.add(source);
    source.onended = () => activeSourcesRef.current.delete(source);
    const startAt = Math.max(context.currentTime, playbackTimeRef.current);
    source.start(startAt);
    playbackTimeRef.current = startAt + buffer.duration;
  };

  const stopPlayback = () => {
    for (const source of activeSourcesRef.current) source.stop();
    activeSourcesRef.current.clear();
    playbackTimeRef.current = audioContextRef.current?.currentTime ?? 0;
  };

  const encodePcm16k = (floatData: Float32Array, inputRate: number) => {
    const frameCount = Math.floor(floatData.length * 16000 / inputRate);
    const pcm = new Int16Array(frameCount);
    for (let index = 0; index < frameCount; index += 1) {
      const sourceIndex = Math.min(floatData.length - 1, Math.floor(index * inputRate / 16000));
      const sample = Math.max(-1, Math.min(1, floatData[sourceIndex]));
      pcm[index] = sample < 0 ? sample * 32768 : sample * 32767;
    }
    let binary = "";
    const bytes = new Uint8Array(pcm.buffer);
    for (let index = 0; index < bytes.length; index += 8192) {
      binary += String.fromCharCode(...bytes.subarray(index, index + 8192));
    }
    return btoa(binary);
  };

  const start = async () => {
    const selectedCustomer = customers.find((customer) => customer.id === customerId);
    if (!selectedCustomer) {
      setError("Select a customer before starting the call.");
      return;
    }
    setError("");
    setLogs([]);
    handledCalls.current.clear();
    setStatus("connecting");
    addLog("system", "Requesting microphone permission…");

    try {
      const tokenResponse = await fetch("/api/realtime/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ customer_id: selectedCustomer.id })
      });
      const tokenData = await tokenResponse.json();
      if (!tokenResponse.ok) throw new Error(tokenData.error || "Could not create Realtime session");
      const ephemeralKey = tokenData.value as string;
      const model = tokenData.model as string;
      const instructions = tokenData.instructions as string;

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      });
      streamRef.current = stream;

      const audioContext = new AudioContext();
      await audioContext.resume();
      audioContextRef.current = audioContext;

      const socket = new WebSocket(
        `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained?access_token=${encodeURIComponent(ephemeralKey)}`
      );
      socketRef.current = socket;

      socket.onopen = () => {
        socket.send(JSON.stringify({
          setup: {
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
            systemInstruction: { parts: [{ text: instructions }] },
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            tools: [{
              functionDeclarations: [
                {
                  name: "update_delivery_address",
                  description: "Update the saved delivery address only after the customer requests a change and explicitly approves the corrected address read back to them.",
                  parameters: {
                    type: "object",
                    properties: {
                      address: { type: "string" },
                      customer_confirmed: { type: "boolean" }
                    },
                    required: ["address", "customer_confirmed"]
                  }
                },
                {
                  name: "confirm_delivery_address",
                  description: "Record that the customer explicitly confirmed the exact saved delivery address.",
                  parameters: {
                    type: "object",
                    properties: {
                      address: { type: "string" },
                      customer_confirmed: { type: "boolean" }
                    },
                    required: ["address", "customer_confirmed"]
                  }
                },
                {
                  name: "get_product_faq",
                  description: "Must be called before answering questions about the product, why it is complimentary, its connection to ICICI Lombard, price, features, safety, or delivery details. Return only approved knowledge.",
                  parameters: {
                    type: "object",
                    properties: { question: { type: "string" } },
                    required: ["question"]
                  }
                },
                {
                  name: "record_call_outcome",
                  description: "Record the simulated call outcome.",
                  parameters: {
                    type: "object",
                    properties: {
                      outcome: { type: "string", enum: ["delivery_ready", "callback_requested", "refused", "wrong_number", "unresolved"] },
                      notes: { type: "string" }
                    },
                    required: ["outcome"]
                  }
                },
                {
                  name: "request_human_followup",
                  description: "Request human follow-up.",
                  parameters: {
                    type: "object",
                    properties: {
                      reason: { type: "string" },
                      language: { type: "string" }
                    },
                    required: ["reason"]
                  }
                }
              ]
            }]
          }
        }));
      };

      socket.onmessage = (message) => {
        void (async () => {
          try {
            const raw = typeof message.data === "string" ? message.data : await message.data.text();
            const event = JSON.parse(raw);

            if (event.setupComplete) {
              setStatus("connected");
              addLog("system", "Voice session connected. The agent is starting the simulated call.");
              socket.send(JSON.stringify({
                realtimeInput: {
                  text: `A person has answered a simulated call. Begin a live conversation in Hindi with a natural time-appropriate greeting, then ask whether you are speaking with ${selectedCustomer.name}. Use that exact roster name but phrase the question naturally in your own words; do not use a fixed script or ask for a representative. Then stop and listen. Do not explain the call purpose or reveal the saved address until the caller confirms their identity. If they speak Gujarati or Marathi, follow their language; otherwise remain in Hindi.`
                }
              }));
              return;
            }

            const serverContent = event.serverContent;
            if (serverContent?.interrupted) stopPlayback();
            if (serverContent?.inputTranscription?.text) {
              addLog("customer", serverContent.inputTranscription.text);
            }
            if (serverContent?.outputTranscription?.text) {
              addLog("agent", serverContent.outputTranscription.text);
            }
            for (const part of serverContent?.modelTurn?.parts || []) {
              if (part.inlineData?.mimeType?.startsWith("audio/")) {
                playPcmAudio(part.inlineData.data);
              }
            }
            if (event.toolCall?.functionCalls) {
              for (const call of event.toolCall.functionCalls) {
                void executeTool(call.name, call.args || {}, call.id);
              }
            }
            if (event.error) {
              throw new Error(event.error.message || "Gemini Live API error");
            }
          } catch (err) {
            const detail = err instanceof Error ? err.message : "Received an unreadable event.";
            addLog("system", detail);
          }
        })();
      };

      socket.onerror = () => addLog("system", "Gemini Live WebSocket error.");
      socket.onclose = (closeEvent) => {
        if (closeEvent.code !== 1000 && status !== "ending") {
          addLog("system", `Voice session closed unexpectedly (${closeEvent.code}).`);
          setStatus("error");
        }
      };

      const source = audioContext.createMediaStreamSource(stream);
      const processor = audioContext.createScriptProcessor(4096, 1, 1);
      processorRef.current = processor;
      processor.onaudioprocess = (audioEvent) => {
        if (socket.readyState !== WebSocket.OPEN || muted) return;
        const input = audioEvent.inputBuffer.getChannelData(0);
        socket.send(JSON.stringify({
          realtimeInput: {
            audio: {
              data: encodePcm16k(input, audioContext.sampleRate),
              mimeType: "audio/pcm;rate=16000"
            }
          }
        }));
      };
      source.connect(processor);
      processor.connect(audioContext.destination);
      addLog("system", "Waiting for Gemini Live setup confirmation…");
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not start voice session";
      setError(message);
      addLog("system", message);
      setStatus("error");
      cleanup();
    }
  };

  const stop = () => {
    setStatus("ending");
    cleanup();
    setStatus("idle");
    addLog("system", "Voice test ended.");
  };

  const toggleMute = () => {
    const next = !muted;
    streamRef.current?.getAudioTracks().forEach((track) => { track.enabled = !next; });
    setMuted(next);
  };

  useEffect(() => () => cleanup(), []);

  const selected = customers.find((c) => c.id === customerId);
  const isActive = status === "connected" || status === "connecting";

  return (
    <main className="shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">F</div>
          <div><strong>FLAREXO</strong><span>VOICE BRAIN POC</span></div>
        </div>
        <div className="environment"><span className="pulse" /> LOCAL DEVELOPMENT</div>
      </header>

      <section className="intro">
        <div className="eyebrow">PHASE 01 · CONVERSATIONAL ENGINE</div>
        <h1>Let's test the <em>voice brain.</em></h1>
        <p>A Hindi-default delivery agent that can also converse in Gujarati and Marathi. This test uses the imported roster and does not place calls or create delivery records.</p>
      </section>

      <section className="workspace">
        <div className="panel call-panel">
          <div className="panel-head">
            <div><div className="eyebrow">LIVE SESSION</div><h2>Outbound simulation</h2></div>
            <div className={`status status-${status}`}><span />{status.toUpperCase()}</div>
          </div>

          <label className="field-label" htmlFor="customer">SIMULATED CUSTOMER</label>
          <select id="customer" value={customerId} onChange={(e) => setCustomerId(e.target.value)} disabled={isActive || customers.length === 0}>
            {customers.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}</option>)}
          </select>

          <div className="customer-card">
            {selected ? (
              <>
                <div className="avatar">{selected.name.split(" ").map((n) => n[0]).join("")}</div>
                <div><strong>{selected.name}</strong><span>{selected.id}</span></div>
              </>
            ) : <div><strong>Loading customer list…</strong></div>}
            <span className="mock-tag">IMPORTED ROSTER</span>
          </div>

          <div className="voice-orb-wrap">
            <div className={`voice-orb ${status === "connected" ? "orb-live" : ""} ${status === "connecting" ? "orb-loading" : ""}`}>
              <div className="orb-core"><span>F</span></div>
            </div>
            <div className="voice-state">{status === "connected" ? "The agent is ready" : status === "connecting" ? "Connecting to Realtime…" : "Ready when you are"}</div>
            <div className="voice-caption">Speak naturally in Hindi, Gujarati, or Marathi</div>
          </div>

          <div className="controls">
            {!isActive ? (
              <button className="primary-button" onClick={() => void start()}>
                <span className="mic-icon">●</span> Start voice test
              </button>
            ) : (
              <>
                <button className="secondary-button" onClick={toggleMute}>{muted ? "Unmute microphone" : "Mute microphone"}</button>
                <button className="danger-button" onClick={stop}>End test</button>
              </>
            )}
          </div>
          {error && <div className="error-box">{error}</div>}
          <div className="privacy-note"><span>◆</span> Browser microphone is used only while the session is active. Use synthetic data only.</div>
        </div>

        <div className="panel transcript-panel">
          <div className="panel-head">
            <div><div className="eyebrow">SESSION ACTIVITY</div><h2>Conversation log</h2></div>
            <span className="log-count">{logs.length} EVENTS</span>
          </div>
          <div className="log-list">
            {logs.length === 0 ? (
              <div className="empty-state"><div className="empty-icon">◌</div><strong>No conversation yet</strong><span>Start the voice test to see customer speech, agent replies and backend tool activity.</span></div>
            ) : logs.map((item) => (
              <div className={`log-item log-${item.kind}`} key={item.id}>
                <div className="log-meta"><span>{item.kind === "agent" ? "FLAREXO AGENT" : item.kind === "customer" ? "CUSTOMER" : item.kind === "tool" ? "BACKEND TOOL" : "SYSTEM"}</span><time>{item.time}</time></div>
                <p>{item.text}</p>
              </div>
            ))}
          </div>
          <div className="log-footer"><span className="live-dot" /> Events stream from the Gemini Live WebSocket</div>
        </div>
      </section>

      <section className="bottom-grid">
        <div className="mini-panel"><span className="mini-icon">◎</span><div><strong>Hindi + Gujarati + Marathi</strong><span>Language-adaptive conversation</span></div></div>
        <div className="mini-panel"><span className="mini-icon">⌘</span><div><strong>Backend-controlled tools</strong><span>Verified call context · Address confirmation · FAQ</span></div></div>
        <div className="mini-panel"><span className="mini-icon">◇</span><div><strong>Strict boundaries</strong><span>Approved information only · Human follow-up</span></div></div>
      </section>
      <footer>FLAREXO PRIVATE LIMITED <span>·</span> INTERNAL TECHNICAL POC <span>·</span> NOT FOR LIVE CUSTOMER CALLS</footer>
    </main>
  );
}
