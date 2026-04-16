import type { FetchStreamTransport } from "@langchain/langgraph-sdk/react";

export type RecordedEvent = {
  t: number;
  event: string;
  data: unknown;
  id?: string;
};

export type RecordedTurn = {
  userInput: string;
  threadId: string;
  startedAt: number;
  events: RecordedEvent[];
};

export type Recording = {
  version: 1;
  createdAt: string;
  turns: RecordedTurn[];
};

// FetchStreamTransport's public type omits `config`, but the SDK passes it
// through — widen here so we can extract thread_id for recording.
type StreamPayload = Parameters<FetchStreamTransport["stream"]>[0] & {
  config?: { configurable?: { thread_id?: string } };
};
type StreamEvent = { id?: string; event: string; data: unknown };

// Controller shared between App (record mode toggle + user input capture)
// and the recording transport wrapper.
export class RecordController {
  private _recording = false;
  private turns: RecordedTurn[] = [];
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

  stop(): Recording {
    this._recording = false;
    const rec: Recording = {
      version: 1,
      createdAt: new Date().toISOString(),
      turns: this.turns,
    };
    this.emit();
    return rec;
  }

  noteUserInput(text: string) {
    if (this._recording) this.pendingInput = text;
  }

  beginTurn(threadId: string): RecordedTurn | null {
    if (!this._recording) return null;
    const turn: RecordedTurn = {
      userInput: this.pendingInput ?? "",
      threadId,
      startedAt: Date.now(),
      events: [],
    };
    this.pendingInput = null;
    this.turns.push(turn);
    this.emit();
    return turn;
  }

  pushEvent(turn: RecordedTurn, evt: StreamEvent, t: number) {
    // Deep-clone at capture time: downstream (the SDK's StreamManager) stores
    // `evt.data` by reference as its streamValues, and subsequent message-mode
    // chunks can mutate nested arrays in place. Without cloning, the recording
    // holds references to objects that keep growing until save time.
    const data = structuredClone(evt.data);
    turn.events.push({ t, event: evt.event, data, id: evt.id });
    this.emit();
  }
}

// Wraps any transport so raw SSE events are captured with timestamps.
export class RecordingTransport {
  private readonly inner: FetchStreamTransport;
  private readonly controller: RecordController;

  constructor(inner: FetchStreamTransport, controller: RecordController) {
    this.inner = inner;
    this.controller = controller;
  }

  async stream(payload: StreamPayload) {
    const upstream = await this.inner.stream(payload);
    const controller = this.controller;
    const threadId = payload.config?.configurable?.thread_id ?? "unknown";
    const turn = controller.beginTurn(String(threadId));
    const startedAt = performance.now();

    async function* wrap() {
      for await (const evt of upstream) {
        if (turn) controller.pushEvent(turn, evt, performance.now() - startedAt);
        yield evt;
      }
    }
    return wrap();
  }
}

// Controller for the replay transport. App owns the instance so the debug
// panel can drive playback (turn index, rate, play/pause).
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

export class ReplayTransport {
  private readonly controller: ReplayController;
  constructor(controller: ReplayController) {
    this.controller = controller;
  }

  async stream(payload: StreamPayload) {
    const turn = this.controller.currentTurn();
    const controller = this.controller;
    const signal = payload.signal;

    async function* gen() {
      if (!turn) return;
      const events = turn.events;
      const startWall = performance.now();

      for (const evt of events) {
        // Scale recorded delay by current rate, re-reading on every iteration
        // so slider changes mid-replay take effect.
        while (!signal.aborted) {
          if (controller.paused) {
            await sleep(50);
            continue;
          }
          const rate = controller.rate;
          const elapsed = performance.now() - startWall;
          const target = evt.t / rate;
          const wait = target - elapsed;
          if (wait <= 0) break;
          await sleep(Math.min(wait, 50));
        }
        if (signal.aborted) return;
        yield { id: evt.id, event: evt.event, data: evt.data };
      }
    }

    return gen();
  }
}

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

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
  if (obj.version !== 1 || !Array.isArray(obj.turns)) {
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
