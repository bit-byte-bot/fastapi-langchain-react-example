"use client";

import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";
import { cjk } from "@streamdown/cjk";
import { code } from "@streamdown/code";
import { math } from "@streamdown/math";
import { mermaid } from "@streamdown/mermaid";
import { ChevronRightIcon } from "lucide-react";
import { memo, useMemo, useState } from "react";
import { Streamdown } from "streamdown";

import { Shimmer } from "./shimmer";

export type ReasoningProps = {
  isStreaming?: boolean;
  children: string;
  className?: string;
};

const streamdownPlugins = { cjk, code, math, mermaid };

function extractPreview(text: string): string {
  const t = text.trim();
  if (!t) return "Thinking";
  const lastLine = t.split("\n").map((s) => s.trim()).filter(Boolean).pop();
  return lastLine ?? t;
}

export const Reasoning = memo(
  ({ isStreaming = false, children, className }: ReasoningProps) => {
    const [open, setOpen] = useState(false);
    const preview = useMemo(() => extractPreview(children), [children]);

    return (
      <Collapsible
        open={open}
        onOpenChange={setOpen}
        className={cn("group/reasoning not-prose", className)}
      >
        <CollapsibleTrigger className="-mx-1 flex w-full items-center gap-1.5 rounded px-1 py-0.5 text-left text-muted-foreground text-[13px] transition-colors hover:text-foreground focus-visible:outline-none">
          <ChevronRightIcon
            className={cn(
              "size-3.5 shrink-0 transition-transform",
              open && "rotate-90",
            )}
          />
          <span className="min-w-0 flex-1 truncate">
            {isStreaming ? (
              <Shimmer as="span" duration={1.5}>
                {preview}
              </Shimmer>
            ) : (
              preview
            )}
          </span>
        </CollapsibleTrigger>
        <CollapsibleContent
          className={cn(
            "mt-2 ml-[7px] border-l-2 border-border/60 pl-3 text-[13px] text-muted-foreground outline-none",
            "data-[state=closed]:fade-out-0 data-[state=closed]:slide-out-to-top-1 data-[state=open]:slide-in-from-top-1 data-[state=closed]:animate-out data-[state=open]:animate-in",
          )}
        >
          <Streamdown plugins={streamdownPlugins}>{children}</Streamdown>
        </CollapsibleContent>
      </Collapsible>
    );
  },
);

Reasoning.displayName = "Reasoning";
