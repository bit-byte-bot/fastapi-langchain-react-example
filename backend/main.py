import json
import os
from contextlib import asynccontextmanager
from typing import Any

from deepagents import create_deep_agent
from dotenv import load_dotenv
from fastapi import FastAPI, Request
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
