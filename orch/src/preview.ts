import type { PortAllocator } from "./ports.js";

/**
 * TTL sweeper — every 30s mark expired previews and free ports (D-18).
 * Adapted from mvOrchestration ProcessSupervisor.startSweeper.
 */
export function startSweeper(
  allocator: PortAllocator,
  onExpire?: (ids: string[]) => void | Promise<void>,
  everyMs = 30_000,
): { stop: () => void } {
  const timer = setInterval(() => {
    const expired = allocator.sweep();
    if (expired.length && onExpire) {
      void Promise.resolve(onExpire(expired)).catch(() => {
        /* best-effort */
      });
    }
  }, everyMs);
  timer.unref?.();
  return {
    stop() {
      clearInterval(timer);
    },
  };
}
