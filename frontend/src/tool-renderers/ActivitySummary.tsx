import { useState } from "react";
import {
  CheckIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  LoaderIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { getToolLabel } from "../tool-labels";

type ToolCallLike = {
  id?: string;
  name: string;
  args: unknown;
};

type Item = {
  done: boolean;
  error: boolean;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  text: string;
};

export function ActivitySummary({
  toolCalls,
  toolResults,
  streaming,
}: {
  toolCalls: ToolCallLike[];
  toolResults: Map<string, string>;
  streaming: boolean;
}) {
  const [open, setOpen] = useState(false);

  const items: Item[] = toolCalls.map((tc) => {
    const resultStr = tc.id ? toolResults.get(tc.id) : undefined;
    const done = Boolean(resultStr);
    const { icon, text } = getToolLabel(tc.name, tc.args, done);
    const error =
      done &&
      typeof resultStr === "string" &&
      /^(error|traceback|exception)/i.test(resultStr.trim());
    return { done, error, icon, text };
  });

  if (items.length === 0) return null;

  // While streaming: surface only the latest in-progress step. Older steps
  // disappear from view until the turn completes.
  const active = streaming ? [...items].reverse().find((i) => !i.done) : undefined;

  if (active) {
    return (
      <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
        <LoaderIcon className="size-3.5 shrink-0 animate-spin text-sky-500" />
        <span className="truncate">{active.text}…</span>
      </div>
    );
  }

  // Turn is done: compact one-line summary, expandable.
  const last = items[items.length - 1];
  const suffix = items.length > 1 ? ` · +${items.length - 1} more` : "";
  const anyError = items.some((i) => i.error);

  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="group -mx-1 flex w-fit items-center gap-1.5 rounded px-1 py-0.5 text-[13px] text-muted-foreground transition-colors hover:text-foreground"
      >
        <ChevronRightIcon
          className={cn(
            "size-3.5 shrink-0 transition-transform",
            open && "rotate-90",
          )}
        />
        {anyError ? (
          <CircleAlertIcon className="size-3.5 shrink-0 text-red-500" />
        ) : (
          <CheckIcon
            className="size-3.5 shrink-0 text-emerald-500"
            strokeWidth={2.5}
          />
        )}
        <span className="truncate">
          {last.text}
          {suffix}
        </span>
      </button>
      {open && (
        <ul className="mt-1 ml-[7px] space-y-0.5 border-l border-border/60 pl-3">
          {items.map((item, i) => {
            const Icon = item.icon;
            return (
              <li
                key={i}
                className="flex items-center gap-2 text-[13px] text-muted-foreground"
              >
                {item.error ? (
                  <CircleAlertIcon className="size-3 shrink-0 text-red-500" />
                ) : item.done ? (
                  <CheckIcon
                    className="size-3 shrink-0 text-emerald-500"
                    strokeWidth={2.5}
                  />
                ) : (
                  <LoaderIcon className="size-3 shrink-0 animate-spin" />
                )}
                <Icon className="size-3.5 shrink-0" />
                <span className="truncate">{item.text}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
