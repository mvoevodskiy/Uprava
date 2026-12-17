# syntax=docker/dockerfile:1.7
# hadolint global ignore=DL3006,DL3008
# Управа — multi-stage build. Context = repository root.
#   target api  — API (Hono on Node 24, TypeScript via tsx), non-root, healthcheck on /health
#                 the same image runs migrations: UPRAVA_MIGRATE_ONLY=1 (one-shot «migrate» service)
#   target web  — Caddy with the built web cabinet; reverse-proxies /api, /health, /ready to the API
#   target opa  — OPA server with the policies baked in (sidecar, the API talks to it over OPA_URL)
ARG NODE_IMAGE=node:24-bookworm-slim
ARG CADDY_IMAGE=caddy:2.10-alpine
ARG OPA_IMAGE=openpolicyagent/opa:1.23.2-static

FROM ${NODE_IMAGE} AS build
WORKDIR /src
ENV CI=1 PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
RUN corepack enable && corepack prepare pnpm@10.34.6 --activate
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json ./
COPY packages ./packages
COPY db ./db
COPY scripts ./scripts
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile \
 && pnpm --filter @uprava/web build \
 && rm -rf packages/web/node_modules packages/web/e2e packages/*/test

FROM ${NODE_IMAGE} AS api
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3100
RUN apt-get update \
 && apt-get install -y --no-install-recommends tini ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && groupadd --system --gid 10001 uprava \
 && useradd --system --uid 10001 --gid uprava --home-dir /app --no-create-home --shell /usr/sbin/nologin uprava
COPY --from=build --chown=root:root /src/package.json /src/pnpm-workspace.yaml /src/tsconfig.json ./
COPY --from=build --chown=root:root /src/node_modules ./node_modules
COPY --from=build --chown=root:root /src/packages ./packages
COPY --from=build --chown=root:root /src/db ./db
# Code is read-only for the runtime user; nothing is written inside the image (PostgreSQL holds the state).
USER uprava
EXPOSE 3100
HEALTHCHECK --interval=15s --timeout=3s --start-period=30s --retries=5 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3100)+'/health').then(r=>process.exit(r.status===200?0:1),()=>process.exit(1))"]
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "--import", "tsx", "packages/api/src/main.ts"]

FROM ${CADDY_IMAGE} AS web
COPY --from=build /src/packages/web/dist /srv/web
COPY deploy/core/Caddyfile /etc/caddy/Caddyfile
HEALTHCHECK --interval=15s --timeout=3s --retries=5 CMD ["wget", "-q", "-O", "/dev/null", "http://127.0.0.1:2019/config/"]

FROM ${OPA_IMAGE} AS opa
COPY opa/policies /policies
USER 10001:10001
EXPOSE 8181
CMD ["run", "--server", "--addr=0.0.0.0:8181", "--skip-version-check", "--log-format=json", "--log-level=info", "--ignore=*_test.rego", "/policies"]
