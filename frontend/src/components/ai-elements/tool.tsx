"use client";

import { Badge } from "@/components/ui/badge";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";
import type { DynamicToolUIPart, ToolUIPart } from "ai";
import {
  CheckIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  CircleIcon,
  LoaderIcon,
  WrenchIcon,
  type LucideIcon,
} from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { isValidElement } from "react";

import { CodeBlock } from "./code-block";

export type ToolProps = ComponentProps<typeof Collapsible>;

export const Tool = ({ className, ...props }: ToolProps) => (
  <Collapsible
    className={cn(
      "group/tool not-prose my-2 w-full overflow-hidden rounded-lg border border-border/60 bg-card/40 text-sm transition-colors hover:border-border",
      className
    )}
    {...props}
  />
);

export type ToolPart = ToolUIPart | DynamicToolUIPart;

export type ToolHeaderProps = {
  title?: string;
  icon?: LucideIcon;
  className?: string;
} & (
  | { type: ToolUIPart["type"]; state: ToolUIPart["state"]; toolName?: never }
  | {
      type: DynamicToolUIPart["type"];
      state: DynamicToolUIPart["state"];
      toolName: string;
    }
);

const statusLabels: Record<ToolPart["state"], string> = {
  "approval-requested": "Awaiting Approval",
  "approval-responded": "Responded",
  "input-available": "Running",
  "input-streaming": "Pending",
  "output-available": "Completed",
  "output-denied": "Denied",
  "output-error": "Error",
};

const statusIcons: Record<ToolPart["state"], ReactNode> = {
  "approval-requested": (
    <LoaderIcon className="size-3.5 text-amber-500 animate-spin" />
  ),
  "approval-responded": (
    <CheckIcon className="size-3.5 text-sky-500" strokeWidth={2.5} />
  ),
  "input-available": (
    <LoaderIcon className="size-3.5 text-muted-foreground animate-spin" />
  ),
  "input-streaming": (
    <CircleIcon className="size-3.5 text-muted-foreground animate-pulse" />
  ),
  "output-available": (
    <CheckIcon className="size-3.5 text-emerald-500" strokeWidth={2.5} />
  ),
  "output-denied": (
    <CircleAlertIcon className="size-3.5 text-orange-500" />
  ),
  "output-error": (
    <CircleAlertIcon className="size-3.5 text-red-500" />
  ),
};

export const getStatusBadge = (status: ToolPart["state"]) => (
  <Badge className="gap-1.5 rounded-full text-xs" variant="secondary">
    {statusIcons[status]}
    {statusLabels[status]}
  </Badge>
);

export const ToolHeader = ({
  className,
  title,
  icon,
  type,
  state,
  toolName,
  ...props
}: ToolHeaderProps) => {
  const derivedName =
    type === "dynamic-tool" ? toolName : type.split("-").slice(1).join("-");
  const Icon = icon ?? WrenchIcon;

  return (
    <CollapsibleTrigger
      className={cn(
        "flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-none",
        className
      )}
      {...props}
    >
      <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground transition-transform group-data-[state=open]/tool:rotate-90" />
      <Icon className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="truncate text-[13px] text-muted-foreground">
        {title ?? derivedName}
      </span>
      <span className="ml-auto flex shrink-0 items-center">
        {statusIcons[state]}
      </span>
    </CollapsibleTrigger>
  );
};

export type ToolContentProps = ComponentProps<typeof CollapsibleContent>;

export const ToolContent = ({ className, ...props }: ToolContentProps) => (
  <CollapsibleContent
    className={cn(
      "overflow-hidden border-t border-border/60 text-popover-foreground outline-none",
      "data-[state=closed]:animate-out data-[state=open]:animate-in",
      "data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
      className
    )}
    {...props}
  />
);

export type ToolInputProps = ComponentProps<"div"> & {
  input: ToolPart["input"];
};

export const ToolInput = ({ className, input, ...props }: ToolInputProps) => (
  <div className={cn("px-3 py-2 text-xs", className)} {...props}>
    <CodeBlock code={JSON.stringify(input, null, 2)} language="json" />
  </div>
);

export type ToolOutputProps = ComponentProps<"div"> & {
  output: ToolPart["output"];
  errorText: ToolPart["errorText"];
};

export const ToolOutput = ({
  className,
  output,
  errorText,
  ...props
}: ToolOutputProps) => {
  if (!(output || errorText)) {
    return null;
  }

  let Output = <div>{output as ReactNode}</div>;

  if (typeof output === "object" && !isValidElement(output)) {
    Output = (
      <CodeBlock code={JSON.stringify(output, null, 2)} language="json" />
    );
  } else if (typeof output === "string") {
    Output = <CodeBlock code={output} language="json" />;
  }

  return (
    <div
      className={cn(
        "overflow-x-auto border-t border-border/60 px-3 py-2 text-xs [&_table]:w-full",
        errorText && "text-destructive",
        className
      )}
      {...props}
    >
      {errorText && <div>{errorText}</div>}
      {Output}
    </div>
  );
};
