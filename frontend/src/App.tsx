import { useMemo, useState, useSyncExternalStore } from "react";
import { useStream, FetchStreamTransport } from "@langchain/langgraph-sdk/react";
import type { Message as LGMessage } from "@langchain/langgraph-sdk";
import { useQuery, useQueryClient } from "@tanstack/react-query";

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
  Reasoning,
  ReasoningContent,
  ReasoningTrigger,
} from "@/components/ai-elements/reasoning";
import {
  Tool,
  ToolContent,
  ToolHeader,
  ToolInput,
  ToolOutput,
} from "@/components/ai-elements/tool";
import {
  PromptInput,
  PromptInputBody,
  PromptInputFooter,
  PromptInputSubmit,
  PromptInputTextarea,
} from "@/components/ai-elements/prompt-input";
import { WeatherCard, type WeatherArgs, type WeatherResult } from "./WeatherCard";

const transport = new FetchStreamTransport({ apiUrl: "/api/stream" });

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
  const threadId = useThreadIdFromUrl();
  const qc = useQueryClient();

  const historyQuery = useQuery({
    queryKey: threadStateKey(threadId),
    queryFn: () => fetchThreadState(threadId!),
    enabled: !!threadId,
  });
  const historyMessages = historyQuery.data?.values.messages ?? EMPTY_MESSAGES;
  const initialValues = useMemo(
    () => ({ messages: historyMessages }),
    [historyMessages],
  );

  const thread = useStream<{ messages: AppMessage[] }>({
    transport,
    messagesKey: "messages",
    threadId,
    onThreadId: writeThreadToUrl,
    initialValues,
    onFinish: (state) => {
      if (!threadId) return;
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

  const status = thread.isLoading ? "streaming" : "ready";

  return (
    <div className="flex flex-col h-dvh max-w-3xl mx-auto p-4 gap-4">
      <h1 className="text-2xl font-semibold">Deep Agent</h1>

      <Conversation className="flex-1">
        <ConversationContent>
          {messages.map((m, i) => {
            if (m.type === "tool") return null;

            if (m.type === "human") {
              const text =
                typeof m.content === "string"
                  ? m.content
                  : JSON.stringify(m.content);
              return (
                <Message from="user" key={m.id ?? i}>
                  <MessageContent>
                    <MessageResponse>{text}</MessageResponse>
                  </MessageContent>
                </Message>
              );
            }

            if (m.type === "ai") {
              const blocks = getBlocks(m);
              const toolCalls: ToolCall[] = m.tool_calls ?? [];
              const isLast = i === messages.length - 1;
              const streaming = thread.isLoading && isLast;

              return (
                <Message from="assistant" key={m.id ?? i}>
                  <MessageContent>
                    {blocks.map((b, bi) => {
                      if (b.type === "thinking" && typeof b.thinking === "string") {
                        
                        const text = b.thinking ?? "";
                        return (
                          <Reasoning key={bi} isStreaming={streaming}>
                            <ReasoningTrigger />
                            <ReasoningContent>{text}</ReasoningContent>
                          </Reasoning>
                        );
                      }
                      if (b.type === "text") {
                        if (!b.text) return null;
                        return <MessageResponse key={bi}>{b.text}</MessageResponse>;
                      }
                      return null;
                    })}

                    {toolCalls.map((tc) => {
                      const resultStr = tc.id ? toolResults.get(tc.id) : undefined;
                      const state = !resultStr
                        ? streaming
                          ? "input-streaming"
                          : "input-available"
                        : "output-available";

                      let output: React.ReactNode = null;
                      if (tc.name === "get_weather") {
                        const result = parseToolResult<WeatherResult>(resultStr);
                        output = (
                          <WeatherCard
                            args={tc.args}
                            result={typeof result === "object" ? result : undefined}
                            streaming={!resultStr}
                          />
                        );
                      } else if (resultStr) {
                        const result = parseToolResult<unknown>(resultStr);
                        output = (
                          <pre className="text-xs whitespace-pre-wrap">
                            {typeof result === "string"
                              ? result
                              : JSON.stringify(result, null, 2)}
                          </pre>
                        );
                      }

                      return (
                        <Tool key={tc.id ?? tc.name} defaultOpen>
                          <ToolHeader
                            type={`tool-${tc.name}` as `tool-${string}`}
                            state={state}
                          />
                          <ToolContent>
                            <ToolInput input={tc.args} />
                            <ToolOutput output={output} errorText={undefined} />
                          </ToolContent>
                        </Tool>
                      );
                    })}
                  </MessageContent>
                </Message>
              );
            }

            return null;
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

      <PromptInput
        onSubmit={(msg, e) => {
          e.preventDefault();
          const text = msg.text?.trim();
          if (!text) return;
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
    </div>
  );
}
