import Fastify from "fastify";
import { z } from "zod";
import { assertSafeProjectLocalPath, PathGuardError } from "./pathGuard.js";
import {
  LIVE_PORT_MAX,
  LIVE_PORT_MIN,
  PortAllocator,
  QuotaExceededError,
} from "./ports.js";
import { startSweeper } from "./preview.js";

const LAN_BASE = process.env.ORCH_LAN_BASE ?? "http://192.168.33.213";
const WORKSPACES_ROOT =
  process.env.ORCH_WORKSPACES_ROOT ?? "/var/lib/uprava-workers/workspaces";
const ORCH_HOME = process.env.ORCH_HOME ?? "/opt/uprava-orch";
const DEFAULT_TTL_MS = Number(process.env.ORCH_PREVIEW_TTL_MS ?? 24 * 3600 * 1000);
const PORT = Number(process.env.ORCH_PORT ?? 9090);
const HOST = process.env.ORCH_HOST ?? "0.0.0.0";

export function buildServer(opts?: {
  allocator?: PortAllocator;
  workspacesRoot?: string;
  orchHome?: string | null;
  lanBase?: string;
  startSweep?: boolean;
}) {
  const allocator =
    opts?.allocator ??
    new PortAllocator({
      portMin: LIVE_PORT_MIN,
      portMax: LIVE_PORT_MAX,
      skipPortProbe: process.env.ORCH_SKIP_PORT_PROBE === "1",
    });
  const workspacesRoot = opts?.workspacesRoot ?? WORKSPACES_ROOT;
  const orchHome = opts?.orchHome === undefined ? ORCH_HOME : opts.orchHome;
  const lanBase = opts?.lanBase ?? LAN_BASE;

  const app = Fastify({ logger: true });

  let sweeper: { stop: () => void } | null = null;
  if (opts?.startSweep !== false) {
    sweeper = startSweeper(allocator);
  }
  app.addHook("onClose", async () => {
    sweeper?.stop();
  });

  app.get("/health", async () => ({ status: "ok", service: "uprava-orch" }));

  app.post("/v1/path-guard/check", async (req, reply) => {
    const body = z
      .object({
        localPath: z.string().min(1),
        workspacesRoot: z.string().optional(),
        orchHome: z.string().nullable().optional(),
      })
      .parse(req.body);
    try {
      assertSafeProjectLocalPath(body.localPath, {
        workspacesRoot: body.workspacesRoot ?? workspacesRoot,
        orchHome: body.orchHome === undefined ? orchHome : body.orchHome,
      });
      return { ok: true };
    } catch (err) {
      if (err instanceof PathGuardError) {
        return reply.code(400).send({ ok: false, error: err.message, code: "path_guard" });
      }
      throw err;
    }
  });

  app.post("/v1/ports/allocate", async (req, reply) => {
    const body = z
      .object({
        initiativeId: z.string().min(1),
        ttlMs: z.number().positive().optional(),
      })
      .parse(req.body);
    try {
      const inst = await allocator.allocate(body.initiativeId, body.ttlMs ?? DEFAULT_TTL_MS);
      const lanUrl = `${lanBase.replace(/\/$/, "")}:${inst.port}/`;
      return {
        id: inst.id,
        initiativeId: inst.initiativeId,
        port: inst.port,
        expiresAt: new Date(inst.expiresAt).toISOString(),
        lanUrl,
        status: inst.status,
      };
    } catch (err) {
      if (err instanceof QuotaExceededError) {
        return reply.code(429).send({ error: err.message, code: "quota_exceeded" });
      }
      throw err;
    }
  });

  app.post("/v1/ports/destroy", async (req, reply) => {
    const body = z.object({ id: z.string().min(1) }).parse(req.body);
    const inst = allocator.release(body.id);
    if (!inst) {
      return reply.code(404).send({ error: "not found", code: "not_found" });
    }
    return { id: inst.id, port: inst.port, status: inst.status };
  });

  app.get("/v1/ports/list", async () => {
    return {
      active: allocator.listActive().map((i) => ({
        id: i.id,
        initiativeId: i.initiativeId,
        port: i.port,
        expiresAt: new Date(i.expiresAt).toISOString(),
        status: i.status,
      })),
      freeCount: allocator.freeCount(),
    };
  });

  app.get("/v1/ports/:id", async (req, reply) => {
    const { id } = z.object({ id: z.string() }).parse(req.params);
    allocator.sweep();
    const inst = allocator.get(id);
    if (!inst) {
      return reply.code(404).send({ error: "not found", code: "not_found" });
    }
    return {
      id: inst.id,
      initiativeId: inst.initiativeId,
      port: inst.port,
      expiresAt: new Date(inst.expiresAt).toISOString(),
      status: inst.status,
      lanUrl: `${lanBase.replace(/\/$/, "")}:${inst.port}/`,
    };
  });

  return { app, allocator };
}

async function main() {
  const { app } = buildServer();
  await app.listen({ port: PORT, host: HOST });
}

const isMain =
  process.argv[1] &&
  (process.argv[1].endsWith("server.ts") || process.argv[1].endsWith("server.js"));

if (isMain) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
