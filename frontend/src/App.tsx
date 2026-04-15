import { useState } from "react";
import { useStream, FetchStreamTransport } from "@langchain/langgraph-sdk/react";
import type { Message } from "@langchain/langgraph-sdk";
import { WeatherCard } from "./WeatherCard";

const transport = new FetchStreamTransport({ apiUrl: "/api/stream" });

type Block =
  | { type: "text"; text: string }
  | { type: "thinking"; thinking: string }
  | { type: "tool_use"; id?: string; name: string; input?: unknown }
  | { type: string; [k: string]: unknown };

type ToolCall = { id?: string; name: string; args: Record<string, unknown> };

function contentBlocks(m: Message): Block[] {
  if (typeof m.content === "string") {
    return m.content ? [{ type: "text", text: m.content }] : [];
  }
  return (m.content as Block[]) ?? [];
}

export default function App() {
  const [input, setInput] = useState("");
  const thread = useStream<{ messages: Message[] }>({
    transport,
    messagesKey: "messages",
  });

  // Map tool_call_id -> ToolMessage content for rendering results
  const toolResults = new Map<string, string>();
  for (const m of thread.messages) {
    if (m.type === "tool" && m.tool_call_id) {
      toolResults.set(
        m.tool_call_id,
        typeof m.content === "string" ? m.content : JSON.stringify(m.content),
      );
    }
  }

  return (
    <div style={{ maxWidth: 820, margin: "2rem auto", fontFamily: "system-ui", padding: "0 1rem" }}>
      <h1>Deep Agent</h1>

      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        {thread.messages.map((m, i) => {
          if (m.type === "tool") return null; // rendered inside tool_use card

          if (m.type === "human") {
            return (
              <Bubble key={m.id ?? i} role="you" bg="#eef">
                <div style={{ whiteSpace: "pre-wrap" }}>
                  {typeof m.content === "string" ? m.content : JSON.stringify(m.content)}
                </div>
              </Bubble>
            );
          }

          if (m.type === "ai") {
            const blocks = contentBlocks(m);
            // tool_calls from LangChain (partial args during streaming)
            const toolCalls: ToolCall[] =
              ((m as unknown as { tool_calls?: ToolCall[] }).tool_calls) ?? [];

            return (
              <Bubble key={m.id ?? i} role="assistant" bg="#f7f7f8">
                {blocks.map((b, bi) => {
                  if (b.type === "thinking") {
                    return (
                      <ThinkingBlock key={bi} text={(b as { thinking: string }).thinking} />
                    );
                  }
                  if (b.type === "text") {
                    return (
                      <div key={bi} style={{ whiteSpace: "pre-wrap", marginTop: bi ? 8 : 0 }}>
                        {(b as { text: string }).text}
                      </div>
                    );
                  }
                  // tool_use blocks are rendered below via tool_calls; skip here
                  return null;
                })}

                {toolCalls.length > 0 && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 10 }}>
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
                      const streaming = thread.isLoading && !resultStr;
                      return (
                        <ToolCallView
                          key={tc.id ?? tc.name}
                          toolCall={tc}
                          result={result}
                          streaming={streaming}
                        />
                      );
                    })}
                  </div>
                )}
              </Bubble>
            );
          }

          return null;
        })}

        {thread.isLoading && <div style={{ opacity: 0.6 }}>…streaming</div>}
        {thread.error ? (
          <div style={{ color: "crimson" }}>
            {String((thread.error as Error)?.message ?? thread.error)}
          </div>
        ) : null}
      </div>

      <form
        style={{ display: "flex", gap: 8, marginTop: 20 }}
        onSubmit={(e) => {
          e.preventDefault();
          if (!input.trim()) return;
          thread.submit({ messages: [{ type: "human", content: input }] });
          setInput("");
        }}
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Try: what's the weather in Tokyo?"
          style={{ flex: 1, padding: 10, borderRadius: 8, border: "1px solid #ccc" }}
          disabled={thread.isLoading}
        />
        {thread.isLoading ? (
          <button type="button" onClick={() => thread.stop()}>Stop</button>
        ) : (
          <button type="submit">Send</button>
        )}
      </form>
    </div>
  );
}

function Bubble({
  role,
  bg,
  children,
}: {
  role: string;
  bg: string;
  children: React.ReactNode;
}) {
  return (
    <div style={{ padding: 12, borderRadius: 10, background: bg }}>
      <div style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: 1, opacity: 0.6, marginBottom: 6 }}>
        {role}
      </div>
      {children}
    </div>
  );
}

function ThinkingBlock({ text }: { text: string }) {
  return (
    <details
      open
      style={{
        background: "#fffaf0",
        border: "1px dashed #e0b37a",
        borderRadius: 8,
        padding: "8px 10px",
        marginBottom: 8,
        fontSize: 13,
      }}
    >
      <summary style={{ cursor: "pointer", color: "#a05a00" }}>💭 reasoning</summary>
      <div style={{ whiteSpace: "pre-wrap", marginTop: 6, color: "#5c3a00" }}>{text}</div>
    </details>
  );
}

function ToolCallView({
  toolCall,
  result,
  streaming,
}: {
  toolCall: ToolCall;
  result: unknown;
  streaming: boolean;
}) {
  if (toolCall.name === "get_weather") {
    return (
      <WeatherCard
        args={toolCall.args as { city?: string; units?: string }}
        result={result as Parameters<typeof WeatherCard>[0]["result"]}
        streaming={streaming}
      />
    );
  }
  // Generic tool call rendering
  return (
    <div
      style={{
        border: "1px solid #ddd",
        borderRadius: 8,
        padding: 10,
        background: "white",
        fontFamily: "ui-monospace, monospace",
        fontSize: 12,
      }}
    >
      <div style={{ fontWeight: 600, marginBottom: 4 }}>
        🔧 {toolCall.name} {streaming ? "…" : ""}
      </div>
      <pre style={{ margin: 0, whiteSpace: "pre-wrap" }}>
        {JSON.stringify(toolCall.args, null, 2)}
      </pre>
      {result !== undefined && (
        <pre
          style={{
            marginTop: 8,
            padding: 8,
            background: "#f3f4f6",
            borderRadius: 6,
            whiteSpace: "pre-wrap",
          }}
        >
          {typeof result === "string" ? result : JSON.stringify(result, null, 2)}
        </pre>
      )}
    </div>
  );
}
