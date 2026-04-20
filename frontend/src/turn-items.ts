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

// Content blocks across providers: Anthropic uses text/thinking/tool_use,
// OpenAI Responses/v1 uses text/reasoning/function_call. Widen at the parse
// boundary — the SDK only types the text/image subset.
type RawBlock = {
  type: string;
  text?: unknown;
  thinking?: unknown;
  id?: unknown;
  call_id?: unknown;
  summary?: unknown;
};

type ReasoningSummaryItem = { type?: string; text?: unknown };

function extractReasoningSummary(summary: unknown): string[] {
  if (!Array.isArray(summary)) return [];
  const out: string[] = [];
  for (const s of summary as ReasoningSummaryItem[]) {
    if (s?.type === "summary_text" && typeof s.text === "string" && s.text) {
      out.push(s.text);
    }
  }
  return out;
}

// Chronological items from one AI message's content. Handles three shapes:
//
//   1. Anthropic list content — blocks with types text/thinking/tool_use.
//      tool_use blocks carry partial_json; we rejoin via m.tool_calls by id.
//   2. OpenAI Responses/v1 list content — blocks with types text/reasoning/
//      function_call. reasoning.summary[*].text streams as the summary
//      arrives; function_call.call_id matches m.tool_calls[*].id.
//   3. OpenAI Chat Completions string content — m.content is a (usually
//      empty) string, tool_calls is a sibling field, and reasoning — when
//      using Responses with output_version="v0" — lives in
//      additional_kwargs.reasoning.
export function getOrderedItems(m: AppMessage): TurnItem[] {
  if (m.type !== "ai") return [];

  const toolCalls = (m.tool_calls ?? []) as ToolCall[];
  const byId = new Map<string, ToolCall>();
  for (const tc of toolCalls) if (tc.id) byId.set(tc.id, tc);

  if (Array.isArray(m.content)) {
    const items: TurnItem[] = [];
    const emitted = new Set<string>();
    for (const b of m.content as RawBlock[]) {
      if (b.type === "text" && typeof b.text === "string" && b.text) {
        items.push({ kind: "text", text: b.text });
      } else if (
        b.type === "thinking" &&
        typeof b.thinking === "string" &&
        b.thinking
      ) {
        items.push({ kind: "thinking", thinking: b.thinking });
      } else if (b.type === "reasoning") {
        for (const text of extractReasoningSummary(b.summary)) {
          items.push({ kind: "thinking", thinking: text });
        }
      } else if (b.type === "tool_use" && typeof b.id === "string") {
        const tc = byId.get(b.id);
        if (tc) {
          items.push({ kind: "tool", toolCall: tc });
          emitted.add(b.id);
        }
      } else if (b.type === "function_call" && typeof b.call_id === "string") {
        const tc = byId.get(b.call_id);
        if (tc) {
          items.push({ kind: "tool", toolCall: tc });
          emitted.add(b.call_id);
        }
      }
    }
    // Tail-append any tool calls whose matching block hasn't streamed in
    // yet (args can be merged onto m.tool_calls before the function_call
    // content block is fully materialized in some chunk orderings).
    for (const tc of toolCalls) {
      if (tc.id && !emitted.has(tc.id)) {
        items.push({ kind: "tool", toolCall: tc });
      }
    }
    return items;
  }

  // String-content path.
  const items: TurnItem[] = [];
  const reasoning = (m.additional_kwargs as
    | { reasoning?: { summary?: unknown } }
    | undefined)?.reasoning;
  for (const text of extractReasoningSummary(reasoning?.summary)) {
    items.push({ kind: "thinking", thinking: text });
  }
  if (typeof m.content === "string" && m.content) {
    items.push({ kind: "text", text: m.content });
  }
  for (const tc of toolCalls) items.push({ kind: "tool", toolCall: tc });
  return items;
}
