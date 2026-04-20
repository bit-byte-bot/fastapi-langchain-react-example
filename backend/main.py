import json
import os
import re
from contextlib import asynccontextmanager
from datetime import datetime
from pathlib import Path
from typing import Any

import httpx
from deepagents import create_deep_agent
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Request
from fastapi.encoders import jsonable_encoder
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from langchain_anthropic import ChatAnthropic
from langchain_core.language_models import BaseChatModel
from langchain_core.tools import tool
from langchain_openai import ChatOpenAI
from langgraph.checkpoint.sqlite.aio import AsyncSqliteSaver

load_dotenv()

DEFAULT_MODEL = os.environ.get("MODEL", "claude-sonnet-4-5")
LITELLM_BASE = (os.environ.get("ANTHROPIC_BASE_URL") or "").rstrip("/")
LITELLM_KEY = os.environ.get("ANTHROPIC_API_KEY") or ""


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


def _use_anthropic_format(model_id: str) -> bool:
    # Claude through our LiteLLM proxy speaks the Anthropic format natively;
    # Gemini also works via the Vertex-Anthropic compatibility path the
    # user has verified. Everything else (gpt*, o*, etc.) must go through
    # ChatOpenAI — ChatAnthropic's prompt-caching middleware (added by
    # deepagents) would stamp `cache_control` on system/tool blocks and the
    # OpenAI endpoint rejects it as an unknown parameter.
    m = model_id.lower()
    return m.startswith("claude") or m.startswith("gemini")


def _is_openai_reasoning_model(model_id: str) -> bool:
    # gpt-5* (except gpt-5-chat, which takes normal temperature and has no
    # reasoning channel) and the o-series emit reasoning tokens. The
    # Responses API is the only surface that streams a summary of those
    # reasoning tokens; Chat Completions only reports the token count.
    m = model_id.lower()
    if m.startswith("gpt-5-chat"):
        return False
    return (
        m.startswith("gpt-5")
        or m.startswith("o1")
        or m.startswith("o3")
        or m.startswith("o4")
    )


def _build_model(model_id: str) -> BaseChatModel:
    if _use_anthropic_format(model_id):
        kwargs: dict[str, Any] = {
            "model_name": model_id,
            "max_tokens": 8192,
            "thinking": {"type": "enabled", "budget_tokens": 2048},
            "default_headers": {
                "anthropic-beta": "interleaved-thinking-2025-05-14",
            },
        }
        if LITELLM_KEY:
            kwargs["api_key"] = LITELLM_KEY
        if LITELLM_BASE:
            kwargs["base_url"] = LITELLM_BASE
        return ChatAnthropic(**kwargs)

    # OpenAI-compatible path: no thinking kwarg, no anthropic-beta header,
    # and deepagents' Anthropic prompt-caching middleware will skip us
    # because we're not a ChatAnthropic instance. OpenAI SDK posts to
    # {base_url}/chat/completions, and LiteLLM exposes those under /v1,
    # so normalize.
    oai_kwargs: dict[str, Any] = {"model": model_id}
    if LITELLM_KEY:
        oai_kwargs["api_key"] = LITELLM_KEY
    if LITELLM_BASE:
        base = LITELLM_BASE.rstrip("/")
        if not base.endswith("/v1"):
            base = f"{base}/v1"
        oai_kwargs["base_url"] = base
    if _is_openai_reasoning_model(model_id):
        # Route this model through /v1/responses so reasoning summaries stream
        # as `{type: "reasoning", summary: [{type: "summary_text", text}]}`
        # content blocks (output_version="responses/v1", the default in
        # langchain-openai 1.0+). Chat Completions has no channel for the
        # summary — only the token count — so staying on it would keep the
        # UI silent even though the model is thinking.
        oai_kwargs["use_responses_api"] = True
        oai_kwargs["reasoning"] = {"summary": "auto"}
    return ChatOpenAI(**oai_kwargs)


SYSTEM_PROMPT = (
    "You are a helpful assistant. When the user asks about weather, "
    "call the get_weather tool. Think step-by-step before acting."
)


def _build_agent(model_id: str, checkpointer):
    # Append a model-specific marker to the system prompt so prompt-hash
    # based caches (notably LiteLLM's Vertex context-cache) don't match
    # across models. Without this, LiteLLM reuses a CachedContent created
    # for an earlier model and Vertex rejects with "CachedContent model
    # has to be the same".
    system = f"{SYSTEM_PROMPT}\n\n[model={model_id}]"
    return create_deep_agent(
        model=_build_model(model_id),
        tools=[get_weather],
        system_prompt=system,
        checkpointer=checkpointer,
    )


def _get_agent(app: FastAPI, model_id: str):
    agents = app.state.agents
    if model_id not in agents:
        agents[model_id] = _build_agent(model_id, app.state.checkpointer)
    return agents[model_id]


DB_PATH = os.environ.get("CHECKPOINT_DB", "checkpoints.sqlite")


@asynccontextmanager
async def lifespan(app: FastAPI):
    async with AsyncSqliteSaver.from_conn_string(DB_PATH) as checkpointer:
        app.state.checkpointer = checkpointer
        app.state.agents = {}
        # Pre-build the default agent so the first request doesn't pay the
        # ChatAnthropic + deepagent graph compile cost.
        _get_agent(app, DEFAULT_MODEL)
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
    # The checkpointer is shared across agents; any agent can read state by
    # thread_id. Use the default one so we don't need a model hint here.
    agent = _get_agent(request.app, DEFAULT_MODEL)
    try:
        state = await agent.aget_state({"configurable": {"thread_id": thread_id}})
    except Exception:
        return {"values": {"messages": []}, "next": []}
    values = state.values or {"messages": []}
    return {"values": jsonable_encoder(values), "next": list(state.next)}


@app.get("/api/models")
async def list_models():
    if not LITELLM_BASE:
        return {"models": [DEFAULT_MODEL], "default": DEFAULT_MODEL}
    headers = {"Authorization": f"Bearer {LITELLM_KEY}"} if LITELLM_KEY else {}
    # LiteLLM proxies expose /models (and /v1/models). Try the bare path,
    # fall through to the OpenAI-prefixed one.
    async with httpx.AsyncClient(timeout=5.0) as client:
        for path in ("/models", "/v1/models"):
            try:
                r = await client.get(f"{LITELLM_BASE}{path}", headers=headers)
            except Exception:
                continue
            if r.status_code != 200:
                continue
            try:
                data = r.json()
            except Exception:
                continue
            raw = data.get("data", data) if isinstance(data, dict) else data
            if not isinstance(raw, list):
                continue
            ids: list[str] = []
            for item in raw:
                if isinstance(item, str):
                    ids.append(item)
                elif isinstance(item, dict):
                    mid = item.get("id") or item.get("model_name") or item.get("name")
                    if isinstance(mid, str):
                        ids.append(mid)
            if ids:
                return {"models": sorted(set(ids)), "default": DEFAULT_MODEL}
    return {"models": [DEFAULT_MODEL], "default": DEFAULT_MODEL}


@app.post("/api/stream")
async def stream(request: Request):
    body = await request.json()
    input_data = body.get("input") or {}
    config = body.get("config") or {}
    configurable = config.get("configurable") or {}
    model_id = configurable.get("model") or DEFAULT_MODEL
    agent = _get_agent(request.app, model_id)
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
