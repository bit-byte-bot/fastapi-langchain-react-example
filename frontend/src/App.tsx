import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useStream, FetchStreamTransport } from "@langchain/langgraph-sdk/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  RecordController,
  RecordingTransport,
  ReplayController,
  ReplayTransport,
} from "./record-replay";
import { DebugPanel } from "./DebugPanel";
import { ModelSelector } from "./ModelSelector";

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
import {
  PromptInput,
  PromptInputBody,
  PromptInputFooter,
  PromptInputSubmit,
  PromptInputTextarea,
} from "@/components/ai-elements/prompt-input";
import { getRichRenderer } from "./tool-renderers";
import { ActivityFeed, type FeedItem } from "./tool-renderers/ActivityFeed";
import { PinnedPlan, type Todo } from "./tool-renderers/PinnedPlan";
import { ReplayControls } from "./tool-renderers/ReplayControls";
import {
  getOrderedItems,
  type AppMessage,
  type ToolCall,
  type TurnItem,
} from "./turn-items";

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

function parseToolResult<T>(str: string | undefined): T | string | undefined {
  if (str === undefined) return undefined;
  try {
    return JSON.parse(str) as T;
  } catch {
    return str;
  }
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
  const [model, setModelState] = useState<string | undefined>(() =>
    typeof window !== "undefined"
      ? sessionStorage.getItem("selectedModel") ?? undefined
      : undefined,
  );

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
        <div className="ml-auto flex items-center gap-2">
          <ModelSelector
            value={model}
            onChange={(m) => {
              if (m === model) return;
              sessionStorage.setItem("selectedModel", m);
              setModelState(m);
              // Providers that cache context against the initial model
              // (Vertex AI in particular) reject a request whose
              // CachedContent model differs from the request's model. Reset
              // to a fresh thread so the next turn starts clean with the
              // newly-selected model.
              writeThreadToUrl(undefined);
              thread.stop();
            }}
          />
          <button
            type="button"
            onClick={() => {
              writeThreadToUrl(undefined);
              thread.stop();
            }}
            className="rounded-md border border-border/60 px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            aria-label="Start a new thread"
          >
            + New thread
          </button>
        </div>
      </div>

      <Conversation className="flex-1">
        <ConversationContent>
          {messages.map((m, i) => {
            if (!m) return null;
            if (m.type === "tool") return null;

            if (m.type === "human") {
              const text =
                typeof m.content === "string"
                  ? m.content
                  : JSON.stringify(m.content);
              return (
                <Message from="user" key={m.id ?? `u-${i}`}>
                  <MessageContent>
                    <MessageResponse>{text}</MessageResponse>
                  </MessageContent>
                </Message>
              );
            }

            if (m.type !== "ai") return null;

            // Un-merged layout: each AI message is its own row. Within a row
            // we show text (streams naturally via the SDK) + an ActivityFeed
            // for that message's thinking + tool calls. Classification across
            // messages is no longer needed — the final-answer message just
            // happens to be the last AI row and streams its text.
            const items = getOrderedItems(m);
            const narration = items
              .filter((it): it is Extract<TurnItem, { kind: "text" }> => it.kind === "text")
              .map((it) => it.text)
              .join("\n\n");

            // Thinking is hidden in the collapsed view (the verb status is
            // all that shows), but kept in feedItems so the chrono trace on
            // expand includes it.
            const feedItems: FeedItem[] = [];
            const richCalls: ToolCall[] = [];
            for (const it of items) {
              if (it.kind === "thinking") {
                feedItems.push(it);
                continue;
              }
              if (it.kind !== "tool") continue;
              const tc = it.toolCall;
              if (tc.name === "write_todos") continue;
              if (getRichRenderer(tc.name)) richCalls.push(tc);
              else feedItems.push({ kind: "tool", toolCall: tc });
            }

            // Skip the row entirely if there's nothing meaningful to show:
            // no narration, no tool calls, no rich card. Thinking-only
            // messages fall in this bucket (thinking items never render on
            // their own).
            const hasToolItem = feedItems.some((it) => it.kind === "tool");
            if (!narration && !hasToolItem && richCalls.length === 0) {
              return null;
            }

            const isInFlight =
              thread.isLoading && i === messages.length - 1;

            return (
              <Message from="assistant" key={m.id ?? `a-${i}`}>
                <MessageContent>
                  {narration && <MessageResponse>{narration}</MessageResponse>}

                  {feedItems.length > 0 && (
                    <ActivityFeed
                      items={feedItems}
                      narration={narration}
                      toolResults={toolResults}
                      streaming={isInFlight}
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
                </MessageContent>
              </Message>
            );
          })}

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
            thread.submit(
              { messages: [{ type: "human", content: text }] },
              model ? { config: { configurable: { model } } } : undefined,
            );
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
