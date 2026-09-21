FROM python:3.12-slim

WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1

COPY pyproject.toml README.md alembic.ini ./
COPY apps apps
COPY domain domain
COPY storage storage
COPY observability observability
COPY orchestration orchestration
COPY llm llm
COPY governance governance
COPY tools tools
COPY workers workers
COPY integrations integrations
COPY policies policies

RUN pip install --no-cache-dir .

EXPOSE 8000
CMD ["uvicorn", "apps.api.main:app", "--host", "0.0.0.0", "--port", "8000"]
