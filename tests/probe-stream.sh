#!/usr/bin/env bash
# Probe /api/stream directly and count tool_calls per AI message in every
# 'values' event. This answers: is the duplication already present on the
# wire, or is it introduced later by the SDK / recorder?
set -euo pipefail

cd "$(dirname "$0")"

PROMPT="${1:-demonstrate interleaved thinking}"
THREAD_ID=$(uuidgen | tr '[:upper:]' '[:lower:]')

BODY_FILE=$(mktemp)
python3 - "$PROMPT" "$THREAD_ID" > "$BODY_FILE" << 'PY'
import json, sys
prompt, thread_id = sys.argv[1], sys.argv[2]
print(json.dumps({
    "input": {"messages": [{"type": "human", "content": prompt}]},
    "config": {"configurable": {"thread_id": thread_id}},
}))
PY

OUT="probe-$(date +%s).sse"
echo "Writing raw SSE to: ${OUT}"

curl -sN -X POST http://localhost:8000/api/stream \
  -H 'content-type: application/json' \
  --data-binary "@$BODY_FILE" > "$OUT"
rm -f "$BODY_FILE"

echo
echo "=== Summarizing 'values' events from wire ==="
python3 - "$OUT" << 'PY'
import json, sys, re
from collections import Counter

path = sys.argv[1]
raw = open(path).read()

blocks = [b for b in re.split(r'\n\n+', raw) if b.strip()]
values_seen = 0
for b in blocks:
    ev, data_lines = None, []
    for line in b.splitlines():
        if line.startswith("event:"):
            ev = line.split(":", 1)[1].strip()
        elif line.startswith("data:"):
            data_lines.append(line.split(":", 1)[1].strip())
    if ev != "values" or not data_lines:
        continue
    values_seen += 1
    payload = json.loads("".join(data_lines))
    msgs = payload.get("messages", []) if isinstance(payload, dict) else []
    parts = []
    for m in msgs:
        if m.get("type") != "ai":
            continue
        tcs = m.get("tool_calls") or []
        ids = [tc.get("id") for tc in tcs]
        counts = Counter(i for i in ids if i)
        dup = sum(c - 1 for c in counts.values())
        top = counts.most_common(1)[0] if counts else ("-", 0)
        parts.append(
            f"ai[{(m.get('id') or '?')[-6:]}] "
            f"tc={len(tcs)} uniq={len(set(ids))} dup={dup} top_rep={top[1]}"
        )
    print(f"values#{values_seen}: " + (" | ".join(parts) if parts else "(no AI)"))

print(f"\nTotal 'values' events: {values_seen}")
PY
