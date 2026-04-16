import { FetchStreamTransport } from "@langchain/langgraph-sdk/react";

// --- Recording format --------------------------------------------------------
// v2 stores raw SSE byte chunks exactly as they came from the fetch reader,
// timestamped with ms-since-turn-start. Bytes are base64'd so the JSON stays
// UTF-8 safe even if a chunk boundary splits a multi-byte sequence.

export type RecordedChunkV2 = { t: number; bytes: string };

export type RecordedTurnV2 = {
  userInput: string;
  threadId: string;
  startedAt: number;
  chunks: RecordedChunkV2[];
};

export type RecordingV2 = {
  version: 2;
  createdAt: string;
  turns: RecordedTurnV2[];
};

// v1 is kept as a read-only format so the four recordings captured before the
// switch still replay.
export type RecordedEventV1 = {
  t: number;
  event: string;
  data: unknown;
  id?: string;
};
export type RecordedTurnV1 = {
  userInput: string;
  threadId: string;
  startedAt: number;
  events: RecordedEventV1[];
};
export type RecordingV1 = {
  version: 1;
  createdAt: string;
  turns: RecordedTurnV1[];
};

export type Recording = RecordingV1 | RecordingV2;
export type RecordedTurn = RecordedTurnV1 | RecordedTurnV2;

// --- Types for transport integration ----------------------------------------

type StreamPayload = Parameters<FetchStreamTransport["stream"]>[0] & {
  config?: { configurable?: { thread_id?: string } };
};

// --- Base64 <-> bytes (browser-safe) ----------------------------------------

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.byteLength; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// --- Record controller ------------------------------------------------------

export class RecordController {
  private _recording = false;
  private turns: RecordedTurnV2[] = [];
  private pendingInput: string | null = null;
  private listeners = new Set<() => void>();

  get isRecording() {
    return this._recording;
  }
  get turnCount() {
    return this.turns.length;
  }

  subscribe = (cb: () => void) => {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  };

  private emit() {
    this.listeners.forEach((cb) => cb());
  }

  start() {
    this._recording = true;
    this.turns = [];
    this.pendingInput = null;
    this.emit();
  }

  stop(): RecordingV2 {
    this._recording = false;
    const rec: RecordingV2 = {
      version: 2,
      createdAt: new Date().toISOString(),
      turns: this.turns,
    };
    this.emit();
    return rec;
  }

  noteUserInput(text: string) {
    if (this._recording) this.pendingInput = text;
  }

  beginTurn(threadId: string): RecordedTurnV2 | null {
    if (!this._recording) return null;
    const turn: RecordedTurnV2 = {
      userInput: this.pendingInput ?? "",
      threadId,
      startedAt: Date.now(),
      chunks: [],
    };
    this.pendingInput = null;
    this.turns.push(turn);
    this.emit();
    return turn;
  }

  pushChunk(turn: RecordedTurnV2, bytes: Uint8Array, t: number) {
    turn.chunks.push({ t, bytes: bytesToBase64(bytes) });
    this.emit();
  }
}

// --- Recording transport ----------------------------------------------------
// Always passthrough; additionally tees the fetch response body into the
// controller when `isRecording` is true. No interpretation of SSE contents —
// whatever the backend puts on the wire is what gets saved.

export class RecordingTransport {
  private readonly apiUrl: string;
  private readonly controller: RecordController;

  constructor(options: { apiUrl: string; controller: RecordController }) {
    this.apiUrl = options.apiUrl;
    this.controller = options.controller;
  }

  stream(payload: StreamPayload) {
    const controller = this.controller;
    const threadId = payload.config?.configurable?.thread_id ?? "unknown";
    const turn = controller.beginTurn(String(threadId));

    const customFetch: typeof fetch = async (url, init) => {
      const resp = await fetch(url, init);
      if (!resp.body || !turn) return resp;
      const [forRecording, forSdk] = resp.body.tee();
      const startedAt = performance.now();
      void drainToRecording(forRecording, turn, startedAt, controller);
      return new Response(forSdk, {
        status: resp.status,
        statusText: resp.statusText,
        headers: resp.headers,
      });
    };

    const inner = new FetchStreamTransport({
      apiUrl: this.apiUrl,
      fetch: customFetch,
    });
    return inner.stream(payload);
  }
}

async function drainToRecording(
  stream: ReadableStream<Uint8Array>,
  turn: RecordedTurnV2,
  startedAt: number,
  controller: RecordController,
) {
  const reader = stream.getReader();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value?.byteLength)
        controller.pushChunk(turn, value, performance.now() - startedAt);
    }
  } catch {
    // Stream cancelled or aborted — stop silently.
  } finally {
    reader.releaseLock();
  }
}

// --- Replay controller ------------------------------------------------------

export class ReplayController {
  private recording: Recording | null = null;
  private _turnIndex = 0;
  private _rate = 1;
  private _paused = false;
  private listeners = new Set<() => void>();

  subscribe = (cb: () => void) => {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  };

  private emit() {
    this.listeners.forEach((cb) => cb());
  }

  get recordingData() {
    return this.recording;
  }
  get turnIndex() {
    return this._turnIndex;
  }
  get rate() {
    return this._rate;
  }
  get paused() {
    return this._paused;
  }
  get turnCount() {
    return this.recording?.turns.length ?? 0;
  }

  loadRecording(rec: Recording) {
    this.recording = rec;
    this._turnIndex = 0;
    this._paused = false;
    this.emit();
  }

  clear() {
    this.recording = null;
    this.emit();
  }

  setRate(r: number) {
    if (!Number.isFinite(r) || r <= 0) return;
    this._rate = Math.min(5, Math.max(0.1, r));
    this.emit();
  }

  setPaused(p: boolean) {
    this._paused = p;
    this.emit();
  }

  setTurnIndex(i: number) {
    if (!this.recording) return;
    const n = this.recording.turns.length;
    if (n === 0) return;
    this._turnIndex = Math.min(n - 1, Math.max(0, i));
    this.emit();
  }

  nextTurn() {
    this.setTurnIndex(this._turnIndex + 1);
  }

  prevTurn() {
    this.setTurnIndex(this._turnIndex - 1);
  }

  currentTurn(): RecordedTurn | null {
    return this.recording?.turns[this._turnIndex] ?? null;
  }
}

// --- Replay transport -------------------------------------------------------
// Same decode pipeline as live (FetchStreamTransport → BytesLineDecoder →
// SSEDecoder). We just hand it a ReadableStream built from the recording.

export class ReplayTransport {
  private readonly controller: ReplayController;
  constructor(controller: ReplayController) {
    this.controller = controller;
  }

  stream(payload: StreamPayload) {
    const turn = this.controller.currentTurn();
    const byteChunks = turn ? toByteChunks(turn) : [];
    const ctrl = this.controller;
    const signal = payload.signal;

    const body = new ReadableStream<Uint8Array>({
      async start(rsController) {
        const startWall = performance.now();
        for (const { t, bytes } of byteChunks) {
          while (!signal.aborted) {
            if (ctrl.paused) {
              await sleep(50);
              continue;
            }
            const rate = ctrl.rate;
            const elapsed = performance.now() - startWall;
            const target = t / rate;
            const wait = target - elapsed;
            if (wait <= 0) break;
            await sleep(Math.min(wait, 50));
          }
          if (signal.aborted) {
            rsController.close();
            return;
          }
          rsController.enqueue(bytes);
        }
        rsController.close();
      },
      cancel() {
        // Playback aborted — nothing to clean up.
      },
    });

    const replayFetch: typeof fetch = async () =>
      new Response(body, {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      });

    const inner = new FetchStreamTransport({
      apiUrl: "/__replay__",
      fetch: replayFetch,
    });
    return inner.stream(payload);
  }
}

// Unify v1 events and v2 chunks into a single byte-chunk timeline.
function toByteChunks(
  turn: RecordedTurn,
): { t: number; bytes: Uint8Array }[] {
  if ("chunks" in turn) {
    return turn.chunks.map((c) => ({ t: c.t, bytes: base64ToBytes(c.bytes) }));
  }
  // v1: re-encode each parsed event as a minimal SSE frame. Timing granularity
  // matches the original capture (one frame per recorded event).
  const enc = new TextEncoder();
  return turn.events.map((e) => {
    let frame = "";
    if (e.id) frame += `id: ${e.id}\n`;
    frame += `event: ${e.event}\n`;
    frame += `data: ${JSON.stringify(e.data)}\n\n`;
    return { t: e.t, bytes: enc.encode(frame) };
  });
}

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

// --- Backend JSON helpers ---------------------------------------------------

export type RecordingMeta = {
  id: string;
  filename: string;
  createdAt: string | null;
  label: string | null;
  turns: number;
};

export async function saveRecordingToBackend(
  rec: Recording,
  label = "",
): Promise<{ id: string; filename: string }> {
  const res = await fetch("/api/recordings", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...rec, label }),
  });
  if (!res.ok) throw new Error(`save failed: ${res.status}`);
  return res.json();
}

export async function listBackendRecordings(): Promise<RecordingMeta[]> {
  const res = await fetch("/api/recordings");
  if (!res.ok) throw new Error(`list failed: ${res.status}`);
  return res.json();
}

export async function fetchBackendRecording(id: string): Promise<Recording> {
  const res = await fetch(`/api/recordings/${encodeURIComponent(id)}`);
  if (!res.ok) throw new Error(`fetch failed: ${res.status}`);
  const obj = (await res.json()) as Recording;
  if ((obj.version !== 1 && obj.version !== 2) || !Array.isArray(obj.turns)) {
    throw new Error("invalid recording body");
  }
  return obj;
}

export async function deleteBackendRecording(id: string): Promise<void> {
  const res = await fetch(`/api/recordings/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  if (!res.ok) throw new Error(`delete failed: ${res.status}`);
}
