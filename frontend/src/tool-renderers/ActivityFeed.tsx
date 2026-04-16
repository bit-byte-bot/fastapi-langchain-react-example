import { useState } from "react";
import {
  CheckIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  LoaderIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { conjugate, toolVerb, verbStatus } from "../verb-status";
import { getToolLabel } from "../tool-labels";
import type { ToolCall } from "../turn-items";

export type FeedItem =
  | { kind: "thinking"; thinking: string }
  | { kind: "tool"; toolCall: ToolCall };

function thinkingPreview(text: string): string {
  const t = text.trim();
  if (!t) return "";
  const lastLine = t.split("\n").map((s) => s.trim()).filter(Boolean).pop();
  return lastLine ?? t;
}

// Collapsed row is the verb-based status line ("Searched for files."); the
// chevron opens a chronological trace of thinking + tool calls that led to
// that status. If no verb can be extracted from the narration (openers,
// unusual phrasing) the whole feed hides — the caller already filters those
// rows out, but returning null keeps this component's contract clean.
export function ActivityFeed({
  items,
  narration,
  toolResults,
  streaming,
}: {
  items: FeedItem[];
  narration: string;
  toolResults: Map<string, string>;
  streaming: boolean;
}) {
  const [open, setOpen] = useState(false);

  const toolItems = items.filter(
    (it): it is Extract<FeedItem, { kind: "tool" }> => it.kind === "tool",
  );
  // No tool activity → no feed. Protects the final-answer message, which
  // only has a thinking block, from picking up an incidental gerund from
  // its Summary markdown (e.g. "Reading") and rendering a bogus verb row.
  if (toolItems.length === 0) return null;

  const hasPending = toolItems.some(
    (it) => it.toolCall.id && !toolResults.has(it.toolCall.id),
  );
  const done = !streaming && !hasPending;

  const anyError = toolItems.some((it) => {
    const id = it.toolCall.id;
    if (!id) return false;
    const res = toolResults.get(id);
    return (
      typeof res === "string" && /^(error|traceback|exception)/i.test(res.trim())
    );
  });

  // Prefer a verb derived from narration ("Let me search for files:" →
  // "Searched for files."). Fall back to a tool-name verb for models that
  // don't narrate (Gemini, etc.) so the row still shows activity.
  const narrationStatus = verbStatus(narration, done);
  const fallbackStatus = (() => {
    if (narrationStatus) return null;
    const firstTool = toolItems[0]?.toolCall.name;
    if (!firstTool) return null;
    const verb = toolVerb(firstTool);
    return verb ? conjugate(verb, done) : null;
  })();
  const status = narrationStatus ?? fallbackStatus;
  if (!status) return null;

  const statusIcon = anyError ? (
    <CircleAlertIcon className="size-3.5 shrink-0 text-red-500" />
  ) : done ? (
    <CheckIcon
      className="size-3.5 shrink-0 text-emerald-500"
      strokeWidth={2.5}
    />
  ) : (
    <LoaderIcon className="size-3.5 shrink-0 animate-spin text-sky-500" />
  );

  const hasTrace = items.length > 0;

  return (
    <div>
      {hasTrace ? (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="-mx-1 flex w-full items-center gap-2 rounded px-1 py-0.5 text-left text-[13px] text-muted-foreground transition-colors hover:text-foreground"
        >
          {statusIcon}
          <span className="min-w-0 flex-1 truncate">{status.text}</span>
          <ChevronRightIcon
            className={cn(
              "size-3.5 shrink-0 transition-transform",
              open && "rotate-90",
            )}
          />
        </button>
      ) : (
        <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
          {statusIcon}
          <span className="min-w-0 flex-1 truncate">{status.text}</span>
        </div>
      )}

      {hasTrace && open && (
        <ul className="mt-1 ml-[7px] space-y-1 border-l border-border/60 pl-3">
          {items.map((it, i) => {
            if (it.kind === "thinking") {
              return (
                <li
                  key={i}
                  className="text-[13px] italic text-muted-foreground/80 whitespace-pre-line"
                >
                  {thinkingPreview(it.thinking)}
                </li>
              );
            }
            const tc = it.toolCall;
            const resultStr = tc.id ? toolResults.get(tc.id) : undefined;
            const toolDone = Boolean(resultStr);
            const { icon: Icon, text: label } = getToolLabel(
              tc.name,
              tc.args,
              toolDone,
            );
            const isError =
              toolDone &&
              typeof resultStr === "string" &&
              /^(error|traceback|exception)/i.test(resultStr.trim());
            return (
              <li
                key={i}
                className="flex items-center gap-2 text-[13px] text-muted-foreground"
              >
                {isError ? (
                  <CircleAlertIcon className="size-3 shrink-0 text-red-500" />
                ) : toolDone ? (
                  <CheckIcon
                    className="size-3 shrink-0 text-emerald-500"
                    strokeWidth={2.5}
                  />
                ) : (
                  <LoaderIcon className="size-3 shrink-0 animate-spin" />
                )}
                <Icon className="size-3.5 shrink-0" />
                <span className="min-w-0 flex-1 truncate">{label}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
