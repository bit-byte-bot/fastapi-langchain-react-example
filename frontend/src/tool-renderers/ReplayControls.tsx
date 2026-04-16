import { useSyncExternalStore } from "react";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  PauseIcon,
  PlayIcon,
  XIcon,
} from "lucide-react";
import type { ReplayController } from "../record-replay";

type Props = {
  replay: ReplayController;
  onPlay: () => void;
  onExit: () => void;
};

export function ReplayControls({ replay, onPlay, onExit }: Props) {
  useSyncExternalStore(replay.subscribe, () =>
    `${replay.turnIndex}/${replay.rate}/${replay.paused}/${replay.turnCount}`,
  );

  const turn = replay.currentTurn();
  const inputLabel = turn?.userInput?.trim() || "(replay)";

  return (
    <div className="rounded-md border border-border bg-background/95 backdrop-blur-sm shadow-sm">
      <div className="flex items-center gap-2 border-b border-border/60 px-3 py-2 text-xs text-muted-foreground">
        <span className="font-mono">replay</span>
        <span className="truncate text-foreground/80">{inputLabel}</span>
        <button
          type="button"
          onClick={onExit}
          className="ml-auto rounded p-1 hover:bg-muted"
          aria-label="Exit replay"
          title="Exit replay"
        >
          <XIcon className="size-3.5" />
        </button>
      </div>
      <div className="flex items-center gap-2 px-3 py-2">
        <button
          type="button"
          onClick={() => replay.prevTurn()}
          disabled={replay.turnIndex <= 0}
          className="rounded border border-border px-2 py-1 hover:bg-muted disabled:opacity-40"
          aria-label="Previous turn"
        >
          <ChevronLeftIcon className="size-3.5" />
        </button>
        <span className="font-mono text-xs text-muted-foreground">
          {replay.turnIndex + 1}/{replay.turnCount}
        </span>
        <button
          type="button"
          onClick={() => replay.nextTurn()}
          disabled={replay.turnIndex >= replay.turnCount - 1}
          className="rounded border border-border px-2 py-1 hover:bg-muted disabled:opacity-40"
          aria-label="Next turn"
        >
          <ChevronRightIcon className="size-3.5" />
        </button>
        <button
          type="button"
          onClick={onPlay}
          className="ml-1 flex items-center gap-1 rounded bg-primary px-2.5 py-1 text-xs text-primary-foreground hover:bg-primary/90"
        >
          <PlayIcon className="size-3" />
          Play turn
        </button>
        <button
          type="button"
          onClick={() => replay.setPaused(!replay.paused)}
          className="rounded border border-border px-2 py-1 hover:bg-muted"
          aria-label={replay.paused ? "Resume" : "Pause"}
          title={replay.paused ? "Resume" : "Pause"}
        >
          <PauseIcon className="size-3.5" />
        </button>
        <label className="ml-auto flex min-w-0 flex-1 items-center gap-2 max-w-[180px]">
          <span className="shrink-0 text-[11px] text-muted-foreground">
            Speed
          </span>
          <input
            type="range"
            min={0.1}
            max={5}
            step={0.1}
            value={replay.rate}
            onChange={(e) => replay.setRate(Number(e.target.value))}
            className="min-w-0 flex-1"
          />
          <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
            {replay.rate.toFixed(1)}x
          </span>
        </label>
      </div>
    </div>
  );
}
