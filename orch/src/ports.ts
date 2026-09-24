import { randomUUID } from "node:crypto";
import net from "node:net";

export const LIVE_PORT_MIN = 30000;
export const LIVE_PORT_MAX = 30199;
export const MAX_PREVIEWS_PER_INITIATIVE = 3;

export class QuotaExceededError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "QuotaExceededError";
  }
}

export interface PreviewInstance {
  id: string;
  initiativeId: string;
  port: number;
  expiresAt: number; // epoch ms
  status: "active" | "expired" | "released";
}

export interface AllocatorConfig {
  portMin?: number;
  portMax?: number;
  maxPerInitiative?: number;
  /** When true, skip bind probe (vitest / CI). */
  skipPortProbe?: boolean;
}

/**
 * In-memory port pool — Postgres SoT for preview rows lives on Core (D-10).
 * Adapted from mvOrchestration ResourceAllocator (pool 30000–30199, quota ≈3).
 */
export class PortAllocator {
  private readonly reserved = new Set<number>();
  private readonly instances = new Map<string, PreviewInstance>();
  private chain: Promise<unknown> = Promise.resolve();
  readonly portMin: number;
  readonly portMax: number;
  readonly maxPerInitiative: number;
  readonly skipPortProbe: boolean;

  constructor(config: AllocatorConfig = {}) {
    this.portMin = config.portMin ?? LIVE_PORT_MIN;
    this.portMax = config.portMax ?? LIVE_PORT_MAX;
    this.maxPerInitiative = config.maxPerInitiative ?? MAX_PREVIEWS_PER_INITIATIVE;
    this.skipPortProbe = config.skipPortProbe ?? false;
  }

  reservedPorts(): number[] {
    return [...this.reserved];
  }

  freeCount(): number {
    return this.portMax - this.portMin + 1 - this.reserved.size;
  }

  listActive(): PreviewInstance[] {
    return [...this.instances.values()].filter((i) => i.status === "active");
  }

  get(id: string): PreviewInstance | undefined {
    return this.instances.get(id);
  }

  checkQuotas(initiativeId: string): void {
    const per = this.listActive().filter((i) => i.initiativeId === initiativeId).length;
    if (per >= this.maxPerInitiative) {
      throw new QuotaExceededError(
        `Лимит инициативы: ${per}/${this.maxPerInitiative} concurrent previews`,
      );
    }
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.chain.then(fn, fn);
    this.chain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  allocate(initiativeId: string, ttlMs: number): Promise<PreviewInstance> {
    return this.enqueue(async () => {
      this.checkQuotas(initiativeId);
      for (let port = this.portMin; port <= this.portMax; port++) {
        if (this.reserved.has(port)) continue;
        if (!this.skipPortProbe && !(await isPortFree(port))) continue;
        this.reserved.add(port);
        const inst: PreviewInstance = {
          id: randomUUID(),
          initiativeId,
          port,
          expiresAt: Date.now() + ttlMs,
          status: "active",
        };
        this.instances.set(inst.id, inst);
        return inst;
      }
      throw new Error(`No free preview port in ${this.portMin}-${this.portMax}`);
    });
  }

  release(id: string): PreviewInstance | undefined {
    const inst = this.instances.get(id);
    if (!inst) return undefined;
    this.reserved.delete(inst.port);
    inst.status = "released";
    return inst;
  }

  /** Mark expired and free ports. Returns expired instance ids. */
  sweep(now = Date.now()): string[] {
    const expired: string[] = [];
    for (const inst of this.instances.values()) {
      if (inst.status !== "active") continue;
      if (inst.expiresAt <= now) {
        this.reserved.delete(inst.port);
        inst.status = "expired";
        expired.push(inst.id);
      }
    }
    return expired;
  }
}

export function isPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.once("listening", () => {
      server.close(() => resolve(true));
    });
    server.listen(port, "127.0.0.1");
  });
}
