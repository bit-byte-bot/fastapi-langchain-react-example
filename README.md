# langchain-deepagents + FastAPI + React (useStream)

Minimal stack:
- **Backend**: FastAPI streaming a `deepagents` graph over SSE.
- **Frontend**: React + Vite using `@langchain/langgraph-sdk/react`'s `useStream` with `FetchStreamTransport`.

The SSE events follow LangGraph's native stream-mode format — `values`, `updates`, and `messages` (a `[message, metadata]` tuple) — which is what `useStream` expects out of the box.

## Run

```bash
# Backend
cd backend
cp .env.example .env  # add ANTHROPIC_API_KEY
uv sync   # or: pip install -e .
uv run python main.py

# Frontend (separate terminal)
cd frontend
npm install
npm run dev
```

Open http://localhost:5173.
