import fs from "node:fs";
import path from "node:path";

export class PathGuardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PathGuardError";
  }
}

export interface PathGuardOpts {
  workspacesRoot: string;
  /** Host prod tree for the orch sidecar itself (e.g. /opt/uprava-orch). */
  orchHome?: string | null;
}

function realOrResolve(p: string): string {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}

/** True when `candidate` is the same path as `root` or a path inside it. */
export function isPathInsideOrEqual(candidate: string, root: string): boolean {
  const a = realOrResolve(candidate);
  const b = realOrResolve(root);
  if (a === b) return true;
  const rel = path.relative(b, a);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/**
 * Ensure a project localPath stays under WORKSPACES_DIR and never overlaps ORCH_HOME.
 */
export function assertSafeProjectLocalPath(localPath: string, opts: PathGuardOpts): void {
  const resolved = path.resolve(localPath);
  const workspaces = path.resolve(opts.workspacesRoot);

  if (!isPathInsideOrEqual(resolved, workspaces)) {
    throw new PathGuardError(
      `localPath «${resolved}» must be under WORKSPACES_DIR («${workspaces}»)`,
    );
  }

  const orchHome = opts.orchHome?.trim();
  if (orchHome) {
    const home = path.resolve(orchHome);
    if (isPathInsideOrEqual(resolved, home) || isPathInsideOrEqual(home, resolved)) {
      throw new PathGuardError(
        `localPath «${resolved}» overlaps ORCH_HOME («${home}») — refuse to touch prod tree`,
      );
    }
  }
}
