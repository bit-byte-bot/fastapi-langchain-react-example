import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useStream, FetchStreamTransport } from "@langchain/langgraph-sdk/react";
import type { Message as LGMessage } from "@langchain/langgraph-sdk";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  RecordController,
  RecordingTransport,
  ReplayController,
  ReplayTransport,
} from "./record-replay";
import { DebugPanel } from "./DebugPanel";

import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from "@/components/ai-elements/conversation";
import {
  Message,
  MessageContent,
  MessageResponse,
} from "@/components/ai-elements/message";
import { Reasoning } from "@/components/ai-elements/reasoning";
import {
  PromptInput,
  PromptInputBody,
  PromptInputFooter,
  PromptInputSubmit,
  PromptInputTextarea,
} from "@/components/ai-elements/prompt-input";
import type { WeatherArgs } from "./WeatherCard";
import { getRichRenderer } from "./tool-renderers";
import { ActivitySummary } from "./tool-renderers/ActivitySummary";
import { PinnedPlan, type Todo } from "./tool-renderers/PinnedPlan";
import { ReplayControls } from "./tool-renderers/ReplayControls";

const recordController = new RecordController();
const replayController = new ReplayController();
const liveTransport = new RecordingTransport({
  apiUrl: "/api/stream",
  controller: recordController,
});
const replayTransport = new ReplayTransport(replayController);

// Exposed for dev/test only. Gated behind Vite's DEV flag so it's dead code
// in production builds.
if (import.meta.env.DEV && typeof window !== "undefined") {
  (window as unknown as Record<string, unknown>).__rr = {
    recordController,
    replayController,
    replayTransport,
    setMode: (m: "live" | "record" | "replay") => {
      modeRef.current = m;
    },
    getMode: () => modeRef.current,
  };
}

type Mode = "live" | "record" | "replay";
// Holds the active mode so the dispatcher (stable across renders) reads the
// current one without rebuilding the transport useStream captured.
const modeRef = { current: "live" as Mode };

const dispatcherTransport = {
  stream: (
    payload: Parameters<FetchStreamTransport["stream"]>[0],
  ): ReturnType<FetchStreamTransport["stream"]> => {
    if (modeRef.current === "replay") return replayTransport.stream(payload);
    return liveTransport.stream(payload);
  },
};

// history.replaceState doesn't fire popstate, so we dispatch a synthetic event
// to notify the external store of writes that happen in-app.
const THREAD_EVENT = "thread-url-change";
const readThreadFromUrl = () =>
  new URL(window.location.href).searchParams.get("thread") ?? undefined;
const writeThreadToUrl = (id: string | undefined) => {
  if (readThreadFromUrl() === id) return;
  const url = new URL(window.location.href);
  if (id) url.searchParams.set("thread", id);
  else url.searchParams.delete("thread");
  window.history.replaceState(null, "", url);
  window.dispatchEvent(new Event(THREAD_EVENT));
};
const subscribeThread = (cb: () => void) => {
  window.addEventListener(THREAD_EVENT, cb);
  window.addEventListener("popstate", cb);
  return () => {
    window.removeEventListener(THREAD_EVENT, cb);
    window.removeEventListener("popstate", cb);
  };
};
const useThreadIdFromUrl = () =>
  useSyncExternalStore(subscribeThread, readThreadFromUrl);

type Block =
  | { type: "text"; text: string }
  | { type: "thinking"; thinking: string };

type ToolCall =
  | { id?: string; name: "get_weather"; args: WeatherArgs }
  | { id?: string; name: string; args: Record<string, unknown> };

function parseToolResult<T>(str: string | undefined): T | string | undefined {
  if (str === undefined) return undefined;
  try {
    return JSON.parse(str) as T;
  } catch {
    return str;
  }
}

type AppMessage = LGMessage<ToolCall>;

// Anthropic emits block kinds (thinking, tool_use) beyond the SDK's
// MessageContentComplex; we widen at the parse boundary and keep only
// the ones we render.
type RawBlock = { type: string; text?: unknown; thinking?: unknown };

function getBlocks(m: AppMessage): Block[] {
  if (typeof m.content === "string") {
    return m.content ? [{ type: "text", text: m.content }] : [];
  }
  return (m.content as RawBlock[]).flatMap((b): Block[] => {
    if (b.type === "text" && typeof b.text === "string") {
      return [{ type: "text", text: b.text }];
    }
    if (b.type === "thinking" && typeof b.thinking === "string") {
      return [{ type: "thinking", thinking: b.thinking }];
    }
    return [];
  });
}

type ThreadState = { values: { messages?: AppMessage[] }; next: string[] };

async function fetchThreadState(id: string): Promise<ThreadState> {
  const res = await fetch(`/api/threads/${id}/state`);
  if (!res.ok) throw new Error(`state ${res.status}`);
  return res.json();
}

const threadStateKey = (id: string | undefined) => ["thread", id] as const;
const EMPTY_MESSAGES: AppMessage[] = [];

export default function App() {
  const [input, setInput] = useState("");
  const urlThreadId = useThreadIdFromUrl();
  const qc = useQueryClient();
  const [mode, setModeState] = useState<Mode>("live");
  const setMode = (m: Mode) => {
    modeRef.current = m;
    setModeState(m);
  };

  // Synthetic threadId for replay. Bumping this triggers the SDK's internal
  // stream.clear() (via its threadId-change useEffect), which resets
  // MessageTupleManager + streamValues so a second Play doesn't double-concat
  // tokens onto the first play's accumulated chunks.
  const [replayNonce, setReplayNonce] = useState(0);
  const threadId =
    mode === "replay" ? `replay-${replayNonce}` : urlThreadId;

  // Skip the history fetch when replaying — synthetic replay ids don't
  // correspond to any real thread on the backend.
  const historyQuery = useQuery({
    queryKey: threadStateKey(threadId),
    queryFn: () => fetchThreadState(threadId!),
    enabled: !!threadId && mode !== "replay",
  });
  const historyMessages = historyQuery.data?.values.messages ?? EMPTY_MESSAGES;
  const initialValues = useMemo(
    () => ({ messages: historyMessages }),
    [historyMessages],
  );

  const thread = useStream<{ messages: AppMessage[] }>({
    transport: dispatcherTransport,
    messagesKey: "messages",
    threadId,
    onThreadId: (id) => {
      // Don't persist synthetic replay ids to the URL.
      if (mode !== "replay") writeThreadToUrl(id);
    },
    initialValues,
    onFinish: (state) => {
      if (!threadId || mode === "replay") return;
      qc.setQueryData(threadStateKey(threadId), {
        values: state.values,
        next: [],
      } satisfies ThreadState);
    },
  });

  // useStream's custom transport exposes only the live session's values via
  // thread.messages; on a fresh page load of an existing thread, nothing has
  // streamed yet, so fall back to the server-checkpointed history.
  const messages =
    thread.messages.length > 0 ? thread.messages : historyMessages;

  const toolResults = new Map<string, string>();
  for (const m of messages) {
    if (m.type === "tool" && m.tool_call_id) {
      toolResults.set(
        m.tool_call_id,
        typeof m.content === "string" ? m.content : JSON.stringify(m.content),
      );
    }
  }

  // Surface the most recent plan from any write_todos call across the
  // conversation; the panel below mutates in place rather than stacking.
  const latestTodos: Todo[] = (() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.type !== "ai") continue;
      const calls = (m.tool_calls ?? []) as ToolCall[];
      for (let j = calls.length - 1; j >= 0; j--) {
        const tc = calls[j];
        if (tc.name === "write_todos") {
          const todos = (tc.args as { todos?: Todo[] }).todos;
          if (Array.isArray(todos)) return todos;
        }
      }
    }
    return [];
  })();

  const status = thread.isLoading ? "streaming" : "ready";

  // Explicit Play-turn trigger: only fires when the user clicks Play in the
  // replay controls. Load / Prev / Next do NOT auto-submit anymore — the user
  // sees what turn is loaded, then presses Play to watch it.
  //
  // We bump replayNonce to force a threadId change, which makes the SDK clear
  // its MessageTupleManager + streamValues. The actual submit happens in the
  // effect below, after the SDK's internal clear() has run.
  const pendingReplayRef = useRef(false);

  useEffect(() => {
    if (!pendingReplayRef.current) return;
    if (mode !== "replay") return;
    pendingReplayRef.current = false;
    const turn = replayController.currentTurn();
    if (!turn) return;
    replayController.setPaused(false);
    thread.submit({
      messages: [{ type: "human", content: turn.userInput || "(replay)" }],
    });
  }, [replayNonce, mode, thread]);

  const triggerReplay = () => {
    pendingReplayRef.current = true;
    setReplayNonce((n) => n + 1);
  };

  const exitReplay = () => {
    replayController.clear();
    setMode("live");
  };

  return (
    <div className="flex flex-col h-dvh max-w-3xl mx-auto px-3 py-2 sm:px-4 sm:py-4 gap-3 sm:gap-4">
      <DebugPanel
        record={recordController}
        replay={replayController}
        mode={mode}
        onModeChange={setMode}
      />
      <div className="flex items-center gap-3 pr-12">
        <h1 className="text-lg sm:text-2xl font-semibold">Deep Agent</h1>
        <button
          type="button"
          onClick={() => {
            writeThreadToUrl(undefined);
            thread.stop();
          }}
          className="ml-auto rounded-md border border-border/60 px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          aria-label="Start a new thread"
        >
          + New thread
        </button>
      </div>

      <Conversation className="flex-1">
        <ConversationContent>
          {(() => {
            // Group consecutive AI messages into one logical turn. DeepAgents
            // often splits a turn across multiple AI messages (tool_calls →
            // tool results → text), and rendering each as its own <Message>
            // makes the hierarchy ambiguous.
            type Turn =
              | { kind: "user"; id: string; text: string }
              | {
                  kind: "assistant";
                  id: string;
                  blocks: Block[];
                  toolCalls: ToolCall[];
                  endIdx: number;
                };
            const turns: Turn[] = [];
            for (let i = 0; i < messages.length; i++) {
              const m = messages[i];
              if (!m) continue;
              if (m.type === "tool") continue;
              if (m.type === "human") {
                const text =
                  typeof m.content === "string"
                    ? m.content
                    : JSON.stringify(m.content);
                turns.push({ kind: "user", id: m.id ?? `u-${i}`, text });
                continue;
              }
              if (m.type === "ai") {
                const last = turns[turns.length - 1];
                const blocks = getBlocks(m);
                const calls = (m.tool_calls ?? []) as ToolCall[];
                if (last?.kind === "assistant") {
                  last.blocks.push(...blocks);
                  last.toolCalls.push(...calls);
                  last.endIdx = i;
                } else {
                  // Copy `calls` — the turn owns its toolCalls array, and later
                  // AI messages in the same turn push into it. Aliasing the
                  // SDK's message.tool_calls here mutated that message's array
                  // on every render, inflating counts unboundedly.
                  turns.push({
                    kind: "assistant",
                    id: m.id ?? `a-${i}`,
                    blocks,
                    toolCalls: [...calls],
                    endIdx: i,
                  });
                }
              }
            }

            return turns.map((turn, ti) => {
              if (turn.kind === "user") {
                return (
                  <Message from="user" key={turn.id}>
                    <MessageContent>
                      <MessageResponse>{turn.text}</MessageResponse>
                    </MessageContent>
                  </Message>
                );
              }

              const isLastTurn = ti === turns.length - 1;
              const hasPendingCalls = turn.toolCalls.some(
                (tc) => tc.id && !toolResults.has(tc.id),
              );
              const streaming = thread.isLoading && isLastTurn;
              const activityStreaming =
                thread.isLoading && (isLastTurn || hasPendingCalls);

              // Aggregate all thinking blocks from this turn (interleaved
              // thinking emits one per tool-call step). Join with a separator
              // so expanded view preserves the reasoning arc, but the trigger
              // preview only surfaces the latest line.
              const thinkingText = turn.blocks
                .filter((b): b is Extract<Block, { type: "thinking" }> =>
                  b.type === "thinking" && typeof b.thinking === "string",
                )
                .map((b) => b.thinking)
                .join("\n\n---\n\n");

              const activityCalls: ToolCall[] = [];
              const richCalls: ToolCall[] = [];
              for (const tc of turn.toolCalls) {
                if (tc.name === "write_todos") continue;
                if (getRichRenderer(tc.name)) richCalls.push(tc);
                else activityCalls.push(tc);
              }

              return (
                <Message from="assistant" key={turn.id}>
                  <MessageContent>
                    {thinkingText && (
                      <Reasoning isStreaming={streaming}>
                        {thinkingText}
                      </Reasoning>
                    )}

                    {activityCalls.length > 0 && (
                      <ActivitySummary
                        toolCalls={activityCalls}
                        toolResults={toolResults}
                        streaming={activityStreaming}
                      />
                    )}

                    {richCalls.map((tc) => {
                      const resultStr = tc.id
                        ? toolResults.get(tc.id)
                        : undefined;
                      const done = Boolean(resultStr);
                      const result = resultStr
                        ? parseToolResult<unknown>(resultStr)
                        : undefined;
                      const Renderer = getRichRenderer(tc.name)!;
                      return (
                        <Renderer
                          key={tc.id ?? tc.name}
                          args={tc.args}
                          result={result}
                          streaming={!done}
                        />
                      );
                    })}

                    {turn.blocks.map((b, bi) => {
                      if (b.type === "text") {
                        if (!b.text) return null;
                        return (
                          <MessageResponse key={`text-${bi}`}>
                            {b.text}
                          </MessageResponse>
                        );
                      }
                      return null;
                    })}
                  </MessageContent>
                </Message>
              );
            });
          })()}

          {thread.error ? (
            <div className="text-destructive text-sm">
              {thread.error instanceof Error
                ? thread.error.message
                : String(thread.error)}
            </div>
          ) : null}
        </ConversationContent>
        <ConversationScrollButton />
      </Conversation>

      {latestTodos.length > 0 && <PinnedPlan todos={latestTodos} />}

      {mode === "replay" ? (
        <ReplayControls
          replay={replayController}
          onPlay={triggerReplay}
          onExit={exitReplay}
        />
      ) : (
        <PromptInput
          onSubmit={(msg, e) => {
            e.preventDefault();
            const text = msg.text?.trim();
            if (!text) return;
            recordController.noteUserInput(text);
            thread.submit({ messages: [{ type: "human", content: text }] });
            setInput("");
          }}
        >
          <PromptInputBody>
            <PromptInputTextarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Try: what's the weather in Tokyo?"
            />
          </PromptInputBody>
          <PromptInputFooter>
            <PromptInputSubmit status={status} onStop={() => thread.stop()} />
          </PromptInputFooter>
        </PromptInput>
      )}
    </div>
  );
}
