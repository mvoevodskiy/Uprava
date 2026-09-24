import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { assertSafeProjectLocalPath, PathGuardError } from "./pathGuard.js";
import { PortAllocator, QuotaExceededError } from "./ports.js";
import { startSweeper } from "./preview.js";

describe("pathGuard", () => {
  it("denies escape outside workspacesRoot", () => {
    const root = mkdtempSync(path.join(tmpdir(), "ws-"));
    const outside = mkdtempSync(path.join(tmpdir(), "out-"));
    expect(() =>
      assertSafeProjectLocalPath(outside, { workspacesRoot: root }),
    ).toThrow(PathGuardError);
  });

  it("denies orchHome overlap", () => {
    const root = mkdtempSync(path.join(tmpdir(), "ws-"));
    const orchHome = path.join(root, "orch-home");
    mkdirSync(orchHome);
    const nested = path.join(orchHome, "nested");
    mkdirSync(nested);
    expect(() =>
      assertSafeProjectLocalPath(nested, { workspacesRoot: root, orchHome }),
    ).toThrow(/ORCH_HOME/);
  });
});

describe("ports + sweeper", () => {
  const allocators: PortAllocator[] = [];
  afterEach(() => {
    allocators.length = 0;
  });

  it("quota deny beyond 3 per initiative", async () => {
    const a = new PortAllocator({
      portMin: 30000,
      portMax: 30100,
      maxPerInitiative: 3,
      skipPortProbe: true,
    });
    allocators.push(a);
    for (let i = 0; i < 3; i++) {
      await a.allocate("init-1", 60_000);
    }
    await expect(a.allocate("init-1", 60_000)).rejects.toBeInstanceOf(QuotaExceededError);
  });

  it("sweeper frees expired ports", async () => {
    const a = new PortAllocator({
      portMin: 30000,
      portMax: 30010,
      skipPortProbe: true,
    });
    allocators.push(a);
    const inst = await a.allocate("init-2", 1);
    expect(a.reservedPorts()).toContain(inst.port);
    // Force expiry
    inst.expiresAt = Date.now() - 1;
    const { stop } = startSweeper(a, undefined, 10);
    await new Promise((r) => setTimeout(r, 40));
    stop();
    expect(a.reservedPorts()).not.toContain(inst.port);
    expect(a.get(inst.id)?.status).toBe("expired");
  });
});
