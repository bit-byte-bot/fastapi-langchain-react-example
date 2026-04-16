import {
  CloudIcon,
  FileIcon,
  FilePenIcon,
  FilePlusIcon,
  FolderIcon,
  ListChecksIcon,
  SearchIcon,
  SquareStackIcon,
  TerminalIcon,
  WrenchIcon,
  type LucideIcon,
} from "lucide-react";

type ToolLabel = { icon: LucideIcon; text: string };

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null;

const str = (v: unknown) =>
  typeof v === "string" ? v : typeof v === "number" ? String(v) : undefined;

const truncate = (s: string, max = 48) =>
  s.length > max ? `${s.slice(0, max - 1)}…` : s;

const basename = (p: string) => p.replace(/\/+$/, "").split("/").pop() || p;

type Formatter = (args: Record<string, unknown>, done: boolean) => ToolLabel;

const formatters: Record<string, Formatter> = {
  get_weather: (a, done) => ({
    icon: CloudIcon,
    text: `${done ? "Checked" : "Checking"} weather in ${str(a.city) ?? "…"}`,
  }),

  // Planning
  write_todos: (_a, done) => ({
    icon: ListChecksIcon,
    text: done ? "Updated the plan" : "Planning",
  }),

  // Virtual filesystem
  ls: (a, done) => ({
    icon: FolderIcon,
    text: `${done ? "Listed" : "Listing"} ${str(a.path) ?? "/"}`,
  }),
  read_file: (a, done) => {
    const p = str(a.file_path) ?? "file";
    return {
      icon: FileIcon,
      text: `${done ? "Read" : "Reading"} ${basename(p)}`,
    };
  },
  write_file: (a, done) => {
    const p = str(a.file_path) ?? "file";
    return {
      icon: FilePlusIcon,
      text: `${done ? "Wrote" : "Writing"} ${basename(p)}`,
    };
  },
  edit_file: (a, done) => {
    const p = str(a.file_path) ?? "file";
    return {
      icon: FilePenIcon,
      text: `${done ? "Edited" : "Editing"} ${basename(p)}`,
    };
  },
  glob: (a, done) => ({
    icon: SearchIcon,
    text: `${done ? "Found" : "Finding"} files matching ${truncate(str(a.pattern) ?? "…", 32)}`,
  }),
  grep: (a, done) => ({
    icon: SearchIcon,
    text: `${done ? "Searched" : "Searching"} for ${truncate(str(a.pattern) ?? "…", 32)}`,
  }),

  // Shell
  execute: (a, done) => {
    const cmd = str(a.command) ?? "";
    const head = truncate(cmd.split("\n")[0] ?? "", 40);
    return {
      icon: TerminalIcon,
      text: `${done ? "Ran" : "Running"} ${head || "command"}`,
    };
  },

  // Sub-agent delegation
  task: (a, done) => ({
    icon: SquareStackIcon,
    text: `${done ? "Delegated" : "Delegating"}: ${truncate(str(a.description) ?? "task", 40)}`,
  }),
};

export function getToolLabel(
  name: string,
  args: unknown,
  done: boolean,
): ToolLabel {
  const a = isRecord(args) ? args : {};
  const fn = formatters[name];
  if (fn) return fn(a, done);

  const pretty = name.replace(/_/g, " ");
  const detail = Object.values(a).find((v) => typeof v === "string") as
    | string
    | undefined;
  const suffix = detail ? ` · ${truncate(detail)}` : "";
  return {
    icon: WrenchIcon,
    text: `${done ? "Ran" : "Running"} ${pretty}${suffix}`,
  };
}
