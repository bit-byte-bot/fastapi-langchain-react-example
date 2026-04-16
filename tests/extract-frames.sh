#!/usr/bin/env bash
# Extract frames from the most recent Playwright video.
#
# Usage:
#   ./extract-frames.sh                # 1 frame per second
#   ./extract-frames.sh 2              # 2 frames per second
#   ./extract-frames.sh 0.5            # 1 frame every 2 seconds
#   FPS=4 ./extract-frames.sh          # via env var
#   VIDEO=path/to.webm ./extract-frames.sh   # specific video
set -euo pipefail

cd "$(dirname "$0")"

FPS="${1:-${FPS:-1}}"

if [[ -z "${VIDEO:-}" ]]; then
  VIDEO=$(find artifacts -type f -name "*.webm" -print0 \
    | xargs -0 stat -f "%m %N" \
    | sort -nr \
    | head -n 1 \
    | awk '{ $1=""; sub(/^ /, ""); print }')
fi

if [[ -z "${VIDEO}" || ! -f "${VIDEO}" ]]; then
  echo "No video found. Run 'npm test' first." >&2
  exit 1
fi

OUT_DIR="frames/$(basename "$(dirname "${VIDEO}")")"
mkdir -p "${OUT_DIR}"

echo "Source video : ${VIDEO}"
echo "Output dir   : ${OUT_DIR}"
echo "Sampling FPS : ${FPS}"

# Probe duration for a quick sanity check.
DUR=$(ffprobe -v error -show_entries format=duration -of default=nw=1:nk=1 "${VIDEO}" || echo "?")
echo "Duration (s) : ${DUR}"

# Extract frames as PNGs, zero-padded sequence.
ffmpeg -y -hide_banner -loglevel warning \
  -i "${VIDEO}" \
  -vf "fps=${FPS}" \
  "${OUT_DIR}/frame-%04d.png"

COUNT=$(find "${OUT_DIR}" -name 'frame-*.png' | wc -l | tr -d ' ')
echo "Extracted ${COUNT} frame(s) -> ${OUT_DIR}/"
