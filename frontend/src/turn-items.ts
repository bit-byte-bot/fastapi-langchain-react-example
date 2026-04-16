import type { Message as LGMessage } from "@langchain/langgraph-sdk";

import type { WeatherArgs } from "./WeatherCard";

export type ToolCall =
  | { id?: string; name: "get_weather"; args: WeatherArgs }
  | { id?: string; name: string; args: Record<string, unknown> };

export type AppMessage = LGMessage<ToolCall>;

export type TurnItem =
  | { kind: "text"; text: string }
  | { kind: "thinking"; thinking: string }
  | { kind: "tool"; toolCall: ToolCall };

// Anthropic content blocks carry types (thinking, tool_use) beyond the SDK's
// MessageContentComplex, so we widen at the parse boundary.
type RawBlock = {
  type: string;
  text?: unknown;
  thinking?: unknown;
  id?: unknown;
};

// Chronological items from one AI message's content. tool_use blocks in the
// raw content carry only the partial_json; we rejoin them with m.tool_calls
// by id so downstream renderers see fully-resolved args.
export function getOrderedItems(m: AppMessage): TurnItem[] {
  if (m.type !== "ai") return [];
  if (typeof m.content === "string") {
    return m.content ? [{ kind: "text", text: m.content }] : [];
  }
  const toolCalls = (m.tool_calls ?? []) as ToolCall[];
  const byId = new Map<string, ToolCall>();
  for (const tc of toolCalls) if (tc.id) byId.set(tc.id, tc);

  const items: TurnItem[] = [];
  for (const b of m.content as RawBlock[]) {
    if (b.type === "text" && typeof b.text === "string" && b.text) {
      items.push({ kind: "text", text: b.text });
    } else if (
      b.type === "thinking" &&
      typeof b.thinking === "string" &&
      b.thinking
    ) {
      items.push({ kind: "thinking", thinking: b.thinking });
    } else if (b.type === "tool_use" && typeof b.id === "string") {
      const tc = byId.get(b.id);
      if (tc) items.push({ kind: "tool", toolCall: tc });
    }
  }
  return items;
}
