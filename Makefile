.PHONY: up down logs install migrate revision api test lint backup restore-test

VENV ?= .venv
PY := $(VENV)/bin/python
PIP := $(VENV)/bin/pip

up:
	docker compose -f compose.dev.yml up -d

down:
	docker compose -f compose.dev.yml down

logs:
	docker compose -f compose.dev.yml logs -f

install:
	python3 -m venv $(VENV)
	$(PIP) install -e ".[dev]"

migrate:
	$(VENV)/bin/alembic upgrade head

revision:
	$(VENV)/bin/alembic revision --autogenerate -m "$(m)"

api:
	$(VENV)/bin/uvicorn apps.api.main:app --host 127.0.0.1 --port 8000 --reload

test:
	$(VENV)/bin/pytest -q

lint:
	$(VENV)/bin/ruff check .

# STUB backups — see infra/backup/README.md (not production-grade)
backup:
	bash infra/scripts/db-backup.sh

restore-test:
	bash infra/scripts/db-restore-test.sh
