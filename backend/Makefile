.PHONY: dev start install

install:
	uv sync

# Auto-reload + debug logs (default)
dev:
	uv run python main.py

# Production-ish: no reload, info logs
start:
	RELOAD=0 uv run python main.py
