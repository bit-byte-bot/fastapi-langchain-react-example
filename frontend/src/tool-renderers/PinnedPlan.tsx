import {
  CheckCircle2Icon,
  CheckIcon,
  ChevronDownIcon,
  CircleIcon,
  ListChecksIcon,
  LoaderIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

export type Todo = {
  content: string;
  status: "pending" | "in_progress" | "completed";
};

const STATUS_ICON = {
  completed: CheckIcon,
  in_progress: LoaderIcon,
  pending: CircleIcon,
} as const;

const STATUS_STYLE = {
  completed: "text-emerald-500",
  in_progress: "text-sky-500 animate-spin",
  pending: "text-muted-foreground",
} as const;

export function PinnedPlan({ todos }: { todos: Todo[] }) {
  const total = todos.length;
  const done = todos.filter((t) => t.status === "completed").length;
  const active = todos.find((t) => t.status === "in_progress");
  const allDone = total > 0 && done === total;

  // When the plan is in progress, stay expanded; when fully done, collapse
  // automatically so the panel recedes but stays available.
  const [open, setOpen] = useState(true);
  useEffect(() => {
    setOpen(!allDone);
  }, [allDone]);

  if (total === 0) return null;

  return (
    <div className="mx-auto w-full max-w-3xl border-t border-border/60 bg-background/95 backdrop-blur-sm">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 px-4 py-2 text-left transition-colors hover:bg-muted/40"
      >
        {allDone ? (
          <CheckCircle2Icon className="size-4 shrink-0 text-emerald-500" />
        ) : (
          <ListChecksIcon className="size-4 shrink-0 text-muted-foreground" />
        )}
        <span className="text-[13px] font-medium">
          {allDone ? "Plan complete" : active?.content ?? "Plan"}
        </span>
        <span className="ml-auto flex items-center gap-2">
          <span className="font-mono text-[11px] text-muted-foreground">
            {done}/{total}
          </span>
          <ChevronDownIcon
            className={cn(
              "size-3.5 text-muted-foreground transition-transform",
              open ? "rotate-180" : "rotate-0",
            )}
          />
        </span>
      </button>
      {open && (
        <ul className="max-h-48 overflow-y-auto border-t border-border/40 px-1 py-1">
          {todos.map((t, i) => {
            const Icon = STATUS_ICON[t.status] ?? CircleIcon;
            return (
              <li
                key={i}
                className="flex items-start gap-2.5 rounded px-3 py-1.5 text-[13px]"
              >
                <Icon
                  className={cn(
                    "mt-0.5 size-3.5 shrink-0",
                    STATUS_STYLE[t.status] ?? "text-muted-foreground",
                  )}
                  strokeWidth={2.5}
                />
                <span
                  className={cn(
                    "leading-snug",
                    t.status === "completed" &&
                      "text-muted-foreground line-through",
                    t.status === "in_progress" && "font-medium text-foreground",
                    t.status === "pending" && "text-foreground/80",
                  )}
                >
                  {t.content}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
