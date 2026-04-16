import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  RecordController,
  ReplayController,
  saveRecordingToBackend,
  listBackendRecordings,
  fetchBackendRecording,
  deleteBackendRecording,
  type RecordingMeta,
} from "./record-replay";

type Props = {
  record: RecordController;
  replay: ReplayController;
  mode: "live" | "record" | "replay";
  onModeChange: (m: "live" | "record" | "replay") => void;
};

export function DebugPanel({ record, replay, mode, onModeChange }: Props) {
  const [recordings, setRecordings] = useState<RecordingMeta[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [loading, setLoading] = useState(false);
  const popoverId = useId();
  const panelRef = useRef<HTMLDivElement>(null);

  useSyncExternalStore(record.subscribe, () => record.turnCount);
  useSyncExternalStore(replay.subscribe, () =>
    `${replay.turnIndex}/${replay.rate}/${replay.paused}/${replay.turnCount}`,
  );

  const refreshRecordings = useCallback(async () => {
    try {
      const list = await listBackendRecordings();
      setRecordings(list);
    } catch {
      setRecordings([]);
    }
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey && e.shiftKey && (e.key === "d" || e.key === "D")) {
        e.preventDefault();
        panelRef.current?.togglePopover();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const onStopSave = async () => {
    const rec = record.stop();
    if (rec.turns.length === 0) {
      alert("No turns recorded");
      return;
    }
    const label = window.prompt("Label for this recording (optional):", "") ?? "";
    try {
      setLoading(true);
      await saveRecordingToBackend(rec, label);
      await refreshRecordings();
    } catch (err) {
      alert(`Save failed: ${(err as Error).message}`);
    } finally {
      setLoading(false);
      onModeChange("live");
    }
  };

  const onLoadSelected = async () => {
    if (!selectedId) return;
    try {
      setLoading(true);
      const rec = await fetchBackendRecording(selectedId);
      replay.loadRecording(rec);
      onModeChange("replay");
    } catch (err) {
      alert(`Load failed: ${(err as Error).message}`);
    } finally {
      setLoading(false);
    }
  };

  const onDeleteSelected = async () => {
    if (!selectedId) return;
    if (!confirm("Delete this recording?")) return;
    try {
      setLoading(true);
      await deleteBackendRecording(selectedId);
      setSelectedId("");
      await refreshRecordings();
    } catch (err) {
      alert(`Delete failed: ${(err as Error).message}`);
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <button
        data-testid="debug-gear"
        aria-label="Open debug panel"
        popoverTarget={popoverId}
        onClick={() => void refreshRecordings()}
        className="fixed top-2 right-2 z-40 rounded-full bg-muted text-muted-foreground w-8 h-8 flex items-center justify-center text-sm hover:bg-muted/80"
        title="Debug panel (Cmd+Shift+D)"
      >
        {"\u2699"}
      </button>
      <div
        ref={panelRef}
        id={popoverId}
        popover="auto"
        data-testid="debug-panel"
        className="fixed inset-auto top-12 right-2 m-0 w-80 rounded-md border bg-background shadow-lg p-3 text-sm space-y-3"
      >
          <div className="flex items-center justify-between">
            <strong>Record / Replay</strong>
            <span
              data-testid="debug-mode"
              className={
                "text-xs px-2 py-0.5 rounded " +
                (mode === "record"
                  ? "bg-red-100 text-red-800"
                  : mode === "replay"
                    ? "bg-amber-100 text-amber-800"
                    : "bg-green-100 text-green-800")
              }
            >
              {mode}
            </span>
          </div>

          <div className="space-y-1">
            <div className="font-medium">Record</div>
            <div className="flex gap-2 flex-wrap">
              {!record.isRecording ? (
                <button
                  data-testid="record-start"
                  className="px-2 py-1 rounded border hover:bg-muted disabled:opacity-50"
                  disabled={mode === "replay"}
                  onClick={() => {
                    record.start();
                    onModeChange("record");
                  }}
                >
                  Start recording
                </button>
              ) : (
                <button
                  data-testid="record-stop"
                  className="px-2 py-1 rounded border hover:bg-muted disabled:opacity-50"
                  onClick={onStopSave}
                  disabled={loading}
                >
                  Stop & save
                </button>
              )}
              <span data-testid="record-turns" className="text-xs opacity-70 self-center">
                {record.turnCount} turn(s)
              </span>
            </div>
          </div>

          <div className="space-y-1 pt-2 border-t">
            <div className="flex items-center justify-between">
              <div className="font-medium">Replay</div>
              <button
                type="button"
                className="text-xs text-muted-foreground hover:text-foreground"
                onClick={() => void refreshRecordings()}
                title="Refresh list"
                data-testid="replay-refresh"
              >
                ↻
              </button>
            </div>
            <select
              data-testid="replay-select"
              className="w-full rounded border bg-background px-2 py-1 text-sm"
              value={selectedId}
              onChange={(e) => setSelectedId(e.target.value)}
            >
              <option value="">
                {recordings.length === 0
                  ? "— no recordings on backend —"
                  : "— select a recording —"}
              </option>
              {recordings.map((r) => {
                const label = r.label ? `${r.label} — ` : "";
                const ts = r.createdAt
                  ? new Date(r.createdAt).toLocaleString()
                  : r.id;
                return (
                  <option key={r.id} value={r.id}>
                    {label}
                    {ts} · {r.turns} turn{r.turns === 1 ? "" : "s"}
                  </option>
                );
              })}
            </select>
            <div className="flex gap-2 flex-wrap items-center">
              <button
                data-testid="replay-load"
                className="px-2 py-1 rounded border hover:bg-muted disabled:opacity-50"
                onClick={() => void onLoadSelected()}
                disabled={!selectedId || loading}
              >
                Load
              </button>
              <button
                data-testid="replay-delete"
                className="px-2 py-1 rounded border hover:bg-muted disabled:opacity-50"
                onClick={() => void onDeleteSelected()}
                disabled={!selectedId || loading}
              >
                Delete
              </button>
              {mode === "replay" && (
                <button
                  data-testid="replay-exit"
                  className="px-2 py-1 rounded border hover:bg-muted"
                  onClick={() => {
                    replay.clear();
                    onModeChange("live");
                  }}
                >
                  Exit replay
                </button>
              )}
            </div>

          </div>

        <div className="text-[10px] opacity-60 pt-2 border-t">
          Cmd+Shift+D toggles this panel.
        </div>
      </div>
    </>
  );
}
