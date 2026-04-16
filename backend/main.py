import json
import os
import re
from contextlib import asynccontextmanager
from datetime import datetime
from pathlib import Path
from typing import Any

from deepagents import create_deep_agent
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Request
from fastapi.encoders import jsonable_encoder
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from langchain_anthropic import ChatAnthropic
from langchain_core.tools import tool
from langgraph.checkpoint.sqlite.aio import AsyncSqliteSaver

load_dotenv()


@tool
def get_weather(city: str, units: str = "fahrenheit") -> dict:
    """Get the current weather for a city. Units: fahrenheit or celsius."""
    base_f = {"San Francisco": 62, "New York": 54, "London": 49, "Tokyo": 71}
    temp_f = base_f.get(city, 68)
    temp = temp_f if units == "fahrenheit" else round((temp_f - 32) * 5 / 9)
    return {
        "city": city,
        "temperature": temp,
        "units": units,
        "condition": "Partly cloudy",
        "humidity": 63,
        "wind_mph": 8,
    }


def _build_model() -> ChatAnthropic:
    kwargs: dict[str, Any] = {
        "model_name": os.environ.get("MODEL", "claude-sonnet-4-5"),
        "max_tokens": 8192,
        "thinking": {"type": "enabled", "budget_tokens": 2048},
        "default_headers": {
            "anthropic-beta": "interleaved-thinking-2025-05-14",
        },
    }
    if api_key := os.environ.get("ANTHROPIC_API_KEY"):
        kwargs["api_key"] = api_key
    if base_url := os.environ.get("ANTHROPIC_BASE_URL"):
        kwargs["base_url"] = base_url
    return ChatAnthropic(**kwargs)


DB_PATH = os.environ.get("CHECKPOINT_DB", "checkpoints.sqlite")


@asynccontextmanager
async def lifespan(app: FastAPI):
    async with AsyncSqliteSaver.from_conn_string(DB_PATH) as checkpointer:
        app.state.agent = create_deep_agent(
            model=_build_model(),
            tools=[get_weather],
            system_prompt=(
                "You are a helpful assistant. When the user asks about weather, "
                "call the get_weather tool. Think step-by-step before acting."
            ),
            checkpointer=checkpointer,
        )
        yield


app = FastAPI(lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


def sse(event: str, data: Any) -> str:
    return f"event: {event}\ndata: {json.dumps(jsonable_encoder(data))}\n\n"


@app.get("/api/threads/{thread_id}/state")
async def get_state(request: Request, thread_id: str):
    agent = request.app.state.agent
    try:
        state = await agent.aget_state({"configurable": {"thread_id": thread_id}})
    except Exception:
        return {"values": {"messages": []}, "next": []}
    values = state.values or {"messages": []}
    return {"values": jsonable_encoder(values), "next": list(state.next)}


@app.post("/api/stream")
async def stream(request: Request):
    agent = request.app.state.agent
    body = await request.json()
    input_data = body.get("input") or {}
    config = body.get("config") or {}
    command = body.get("command")

    graph_input: Any
    if command:
        from langgraph.types import Command
        graph_input = Command(**command)
    else:
        graph_input = input_data

    async def gen():
        try:
            async for mode, chunk in agent.astream(
                graph_input,
                config=config,
                stream_mode=["values", "updates", "messages"],
            ):
                if mode == "messages":
                    msg, meta = chunk
                    yield sse("messages", [msg, meta])
                else:
                    yield sse(mode, chunk)
        except Exception as e:
            yield sse("error", {"message": str(e)})

    return StreamingResponse(
        gen(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


RECORDINGS_DIR = Path(os.environ.get("RECORDINGS_DIR", "./recordings")).resolve()
RECORDINGS_DIR.mkdir(exist_ok=True)


_SLUG_RE = re.compile(r"[^a-z0-9-]+")


def _slug(s: str) -> str:
    return _SLUG_RE.sub("-", s.lower()).strip("-")[:40]


def _recording_path(rec_id: str) -> Path:
    if not rec_id or "/" in rec_id or ".." in rec_id:
        raise HTTPException(400, "invalid id")
    p = (RECORDINGS_DIR / f"{rec_id}.json").resolve()
    if RECORDINGS_DIR not in p.parents:
        raise HTTPException(400, "invalid id")
    return p


@app.get("/api/recordings")
async def list_recordings():
    items = []
    for p in sorted(RECORDINGS_DIR.glob("*.json"), reverse=True):
        try:
            with p.open() as f:
                data = json.load(f)
        except Exception:
            continue
        items.append({
            "id": p.stem,
            "filename": p.name,
            "createdAt": data.get("createdAt"),
            "label": data.get("label"),
            "turns": len(data.get("turns", [])),
        })
    return items


@app.get("/api/recordings/{rec_id}")
async def get_recording(rec_id: str):
    p = _recording_path(rec_id)
    if not p.exists():
        raise HTTPException(404, "not found")
    with p.open() as f:
        return json.load(f)


@app.post("/api/recordings")
async def save_recording(request: Request):
    body = await request.json()
    if not isinstance(body, dict) or "turns" not in body:
        raise HTTPException(400, "invalid recording body")
    label = body.get("label") or ""
    ts = datetime.now().strftime("%Y%m%d-%H%M%S")
    slug = _slug(label)
    name = f"{ts}-{slug}" if slug else ts
    p = _recording_path(name)
    # Collision guard if two recordings arrive within the same second.
    counter = 0
    while p.exists():
        counter += 1
        p = _recording_path(f"{name}-{counter}")
    with p.open("w") as f:
        json.dump(body, f)
    return {"id": p.stem, "filename": p.name}


@app.delete("/api/recordings/{rec_id}")
async def delete_recording(rec_id: str):
    p = _recording_path(rec_id)
    if not p.exists():
        raise HTTPException(404, "not found")
    p.unlink()
    return {"ok": True}


if __name__ == "__main__":
    import uvicorn

    reload = os.environ.get("RELOAD", "1") != "0"
    uvicorn.run(
        "main:app" if reload else app,
        host=os.environ.get("HOST", "0.0.0.0"),
        port=int(os.environ.get("PORT", "8000")),
        reload=reload,
        reload_dirs=["."] if reload else None,
        log_level=os.environ.get("LOG_LEVEL", "debug" if reload else "info"),
    )
