import { useState, useSyncExternalStore } from "react";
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
import { WeatherCard } from "./WeatherCard";

const transport = new FetchStreamTransport({ apiUrl: "/api/stream" });

const THREAD_EVENT = "thread-url-change";
const readThreadFromUrl = () =>
  new URL(window.location.href).searchParams.get("thread") ?? undefined;
const writeThreadToUrl = (id: string | undefined) => {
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
function useThreadIdFromUrl() {
  return useSyncExternalStore(
    subscribeThread,
    readThreadFromUrl,
    () => undefined,
  );
}

type Block =
  | { type: "text"; text: string }
  | { type: "thinking"; thinking: string }
  | { type: "tool_use"; id?: string; name?: string; input?: unknown }
  | { type: string; [k: string]: unknown };

type ToolCall = { id?: string; name: string; args: Record<string, unknown> };

function getBlocks(m: LGMessage): Block[] {
  if (typeof m.content === "string") {
    return m.content ? [{ type: "text", text: m.content }] : [];
  }
  return (m.content as Block[]) ?? [];
}

type ThreadState = { values: { messages?: LGMessage[] }; next: string[] };

async function fetchThreadState(id: string): Promise<ThreadState> {
  const res = await fetch(`/api/threads/${id}/state`);
  if (!res.ok) throw new Error(`state ${res.status}`);
  return res.json();
}

const threadStateKey = (id: string | undefined) => ["thread", id] as const;

export default function App() {
  const [input, setInput] = useState("");
  const threadId = useThreadIdFromUrl();
  const qc = useQueryClient();

  const historyQuery = useQuery({
    queryKey: threadStateKey(threadId),
    queryFn: () => fetchThreadState(threadId!),
    enabled: !!threadId,
  });
  const historyMessages = historyQuery.data?.values.messages ?? [];

  const thread = useStream<{ messages: LGMessage[] }>({
    transport,
    messagesKey: "messages",
    threadId,
    onThreadId: writeThreadToUrl,
    initialValues: { messages: historyMessages },
    onFinish: () => {
      const current = readThreadFromUrl();
      if (current) void qc.invalidateQueries({ queryKey: threadStateKey(current) });
    },
  });

  // Custom transport: thread.messages is only populated while/after a submit
  // in the current session. On fresh page load with an existing thread, fall
  // back to the server-checkpointed history (via react-query).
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
              const toolCalls: ToolCall[] =
                (m as unknown as { tool_calls?: ToolCall[] }).tool_calls ?? [];
              const isLast = i === messages.length - 1;
              const streaming = thread.isLoading && isLast;

              return (
                <Message from="assistant" key={m.id ?? i}>
                  <MessageContent>
                    {blocks.map((b, bi) => {
                      if (b.type === "thinking") {
                        const text = (b as { thinking: string }).thinking ?? "";
                        return (
                          <Reasoning key={bi} isStreaming={streaming}>
                            <ReasoningTrigger />
                            <ReasoningContent>{text}</ReasoningContent>
                          </Reasoning>
                        );
                      }
                      if (b.type === "text") {
                        const text = (b as { text: string }).text;
                        if (!text) return null;
                        return <MessageResponse key={bi}>{text}</MessageResponse>;
                      }
                      return null;
                    })}

                    {toolCalls.map((tc) => {
                      const resultStr = tc.id ? toolResults.get(tc.id) : undefined;
                      let result: unknown;
                      if (resultStr) {
                        try {
                          result = JSON.parse(resultStr);
                        } catch {
                          result = resultStr;
                        }
                      }
                      const state = !resultStr
                        ? streaming
                          ? "input-streaming"
                          : "input-available"
                        : "output-available";

                      const output =
                        tc.name === "get_weather" ? (
                          <WeatherCard
                            args={tc.args as { city?: string; units?: string }}
                            result={
                              result as Parameters<
                                typeof WeatherCard
                              >[0]["result"]
                            }
                            streaming={!resultStr}
                          />
                        ) : resultStr ? (
                          <pre className="text-xs whitespace-pre-wrap">
                            {typeof result === "string"
                              ? result
                              : JSON.stringify(result, null, 2)}
                          </pre>
                        ) : null;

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
              {String((thread.error as Error)?.message ?? thread.error)}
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
