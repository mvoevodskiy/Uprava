import { spawn } from 'node:child_process';
import {
  readFileSync,
  chmodSync,
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path';
import { buildDockerCliEnv, companyUidGid, safeChown } from './isolation';

export interface AgentToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export const AGENT_TOOL_DEFINITIONS: AgentToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'list_files',
      description: 'List files and directories inside the shared company workspace (/workspace).',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Optional relative subdirectory path inside /workspace (defaults to root).' },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: 'Read a UTF-8 text file from the shared company workspace (/workspace). Truncated to 32 KB.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Relative file path inside /workspace.' },
          maxBytes: { type: 'integer', description: 'Optional maximum bytes to read (1..32768, default 32768).' },
        },
        required: ['path'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_file',
      description: 'Create or overwrite a UTF-8 text file inside the shared company workspace (/workspace). Parent directories are created automatically. Max 256 KB.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Relative file path inside /workspace.' },
          content: { type: 'string', description: 'Full UTF-8 file content to write.' },
        },
        required: ['path', 'content'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_command',
      description: 'Execute a shell command inside an isolated network-disabled Node 24 Docker sandbox with the shared company workspace mounted at /workspace.',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string', description: 'Shell command to run via sh -c in /workspace.' },
          timeoutSeconds: { type: 'integer', description: 'Optional timeout in seconds (1..60, default 30).' },
        },
        required: ['command'],
        additionalProperties: false,
      },
    },
  },
];

export const MAX_READ_BYTES = 32 * 1024;
export const MAX_WRITE_BYTES = 256 * 1024;
export const MAX_CMD_OUTPUT_BYTES = 16 * 1024;
export const MAX_LIST_ENTRIES = 200;

export interface ToolCommandInput {
  companyId: string;
  runId: string;
  step: number;
  sharedDir: string;
  command: string;
  timeoutMs: number;
  image: string;
  signal: AbortSignal;
}

export interface ToolCommandResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

export type ToolCommandRunner = (input: ToolCommandInput) => Promise<ToolCommandResult>;

export interface ToolExecutionResult {
  success: boolean;
  output: string;
  summary: string;
}

export function ensureSharedWorkspace(sharedDir: string, companyId: string): string {
  const abs = resolve(sharedDir);
  const { uid, gid } = companyUidGid(companyId);
  mkdirSync(abs, { recursive: true, mode: 0o700 });
  chmodSync(abs, 0o700);
  safeChown(abs, uid, gid);
  return realpathSync(abs);
}

/**
 * Resolves a relative path strictly inside sharedRoot, blocking absolute paths,
 * null bytes, ".." traversal, and symlinks pointing outside sharedRoot.
 */
export function resolveSafeWorkspacePath(
  sharedRoot: string,
  rawPath: string | undefined,
  opts: { allowRoot?: boolean; forbidSymlinkTarget?: boolean } = {},
): { absPath: string; relPath: string } {
  const rootReal = realpathSync(resolve(sharedRoot));
  const cleaned = (rawPath ?? '').trim();

  if (cleaned === '' || cleaned === '.' || cleaned === './') {
    if (!opts.allowRoot) throw new Error('Path must not be empty');
    return { absPath: rootReal, relPath: '' };
  }
  if (cleaned.includes('\0')) throw new Error('Path contains invalid null byte');
  if (isAbsolute(cleaned) || cleaned.startsWith('/') || cleaned.startsWith('\\')) {
    throw new Error('Absolute paths are forbidden; use a path relative to /workspace');
  }

  const normalized = normalize(cleaned).replace(/\\/g, '/');
  const segments = normalized.split('/').filter((s) => s !== '' && s !== '.');
  if (segments.some((s) => s === '..')) {
    throw new Error('Path traversal ("..") is forbidden');
  }
  if (segments.length === 0) {
    if (!opts.allowRoot) throw new Error('Path must not be empty');
    return { absPath: rootReal, relPath: '' };
  }

  // Walk each component from rootReal and reject any symlink escaping rootReal.
  let current = rootReal;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]!;
    const next = join(current, seg);
    if (!next.startsWith(rootReal + sep) && next !== rootReal) {
      throw new Error('Resolved path escaped workspace root');
    }
    if (existsSync(next)) {
      const st = lstatSync(next);
      if (st.isSymbolicLink()) {
        if (opts.forbidSymlinkTarget && i === segments.length - 1) {
          throw new Error('Writing through symlinks is forbidden');
        }
        const targetReal = realpathSync(next);
        if (targetReal !== rootReal && !targetReal.startsWith(rootReal + sep)) {
          throw new Error('Symlink points outside workspace root');
        }
        current = targetReal;
        continue;
      }
    }
    current = next;
  }

  const finalAbs = resolve(rootReal, ...segments);
  if (finalAbs !== rootReal && !finalAbs.startsWith(rootReal + sep)) {
    throw new Error('Resolved path escaped workspace root');
  }
  return { absPath: finalAbs, relPath: relative(rootReal, finalAbs).replace(/\\/g, '/') };
}

function listFilesRecursive(rootReal: string, startDir: string): Array<{ path: string; kind: 'file' | 'dir'; size?: number }> {
  const entries: Array<{ path: string; kind: 'file' | 'dir'; size?: number }> = [];
  const stack: string[] = [startDir];

  while (stack.length > 0 && entries.length < MAX_LIST_ENTRIES) {
    const dir = stack.pop()!;
    const children = readdirSync(dir).sort();
    for (const name of children) {
      if (entries.length >= MAX_LIST_ENTRIES) break;
      if (name === '.git' || name === 'node_modules') continue;
      const full = join(dir, name);
      let st;
      try {
        st = lstatSync(full);
      } catch {
        continue;
      }
      if (st.isSymbolicLink()) {
        try {
          const target = realpathSync(full);
          if (target !== rootReal && !target.startsWith(rootReal + sep)) continue;
        } catch {
          continue;
        }
      }
      const rel = relative(rootReal, full).replace(/\\/g, '/');
      if (st.isDirectory()) {
        entries.push({ path: rel + '/', kind: 'dir' });
        stack.push(full);
      } else if (st.isFile()) {
        entries.push({ path: rel, kind: 'file', size: st.size });
      }
    }
  }
  return entries.sort((a, b) => a.path.localeCompare(b.path));
}

function truncateUtf8(buf: Buffer, maxBytes: number): { text: string; truncated: boolean } {
  if (buf.byteLength <= maxBytes) return { text: buf.toString('utf8'), truncated: false };
  return { text: buf.subarray(0, maxBytes).toString('utf8'), truncated: true };
}

export function buildToolDockerArgs(input: ToolCommandInput): { containerName: string; args: string[] } {
  const safeRun = input.runId.replace(/[^a-zA-Z0-9_.-]/g, '-');
  const containerName = `uprava-tool-${safeRun}-s${input.step}-${Date.now().toString(36)}`.slice(0, 63);
  const { uid, gid } = companyUidGid(input.companyId);
  const args = [
    'run', '--rm',
    '--name', containerName,
    '--user', `${uid}:${gid}`,
    '--network=none',
    '--read-only',
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges:true',
    '--tmpfs', '/tmp:rw,nosuid,nodev,size=256m',
    '--cpus', '1.0',
    '--memory', '1g',
    '--pids-limit', '128',
    '-v', `${input.sharedDir}:/workspace`,
    '-w', '/workspace',
    '-e', 'HOME=/tmp/home',
    '-e', 'CI=true',
    input.image,
    'sh', '-c', input.command,
  ];
  return { containerName, args };
}

/**
 * Executes a shell command inside a hardened, network-disabled Docker container
 * mounted to the company's shared workspace.
 */
export function runDockerToolCommand(input: ToolCommandInput): Promise<ToolCommandResult> {
  return new Promise<ToolCommandResult>((resolvePromise, rejectPromise) => {
    const { containerName, args } = buildToolDockerArgs(input);
    const child = spawn('docker', args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: buildDockerCliEnv({}),
    });

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let timedOut = false;
    let settled = false;

    const killContainer = () => {
      try {
        spawn('docker', ['rm', '-f', containerName], { stdio: 'ignore', env: buildDockerCliEnv({}) });
      } catch {
        // ignore cleanup failure
      }
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
    };

    const onAbort = () => {
      killContainer();
    };
    if (input.signal.aborted) {
      onAbort();
    } else {
      input.signal.addEventListener('abort', onAbort, { once: true });
    }

    const timer = setTimeout(() => {
      timedOut = true;
      killContainer();
    }, Math.max(1000, input.timeoutMs));

    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdoutBytes < MAX_CMD_OUTPUT_BYTES + 1024) {
        stdoutChunks.push(chunk);
        stdoutBytes += chunk.byteLength;
      }
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderrBytes < MAX_CMD_OUTPUT_BYTES + 1024) {
        stderrChunks.push(chunk);
        stderrBytes += chunk.byteLength;
      }
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      input.signal.removeEventListener('abort', onAbort);
      rejectPromise(err);
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      input.signal.removeEventListener('abort', onAbort);
      const out = truncateUtf8(Buffer.concat(stdoutChunks), MAX_CMD_OUTPUT_BYTES);
      const err = truncateUtf8(Buffer.concat(stderrChunks), MAX_CMD_OUTPUT_BYTES);
      resolvePromise({
        exitCode: code,
        stdout: out.truncated ? out.text + '\n...[stdout truncated]' : out.text,
        stderr: err.truncated ? err.text + '\n...[stderr truncated]' : err.text,
        timedOut,
      });
    });
  });
}

export function briefToolArgs(name: string, args: Record<string, unknown>): Record<string, unknown> {
  const short = (v: unknown, max = 120) => {
    if (typeof v !== 'string') return v;
    return v.length > max ? v.slice(0, max - 3) + '...' : v;
  };
  if (name === 'list_files') return { path: short(args.path ?? '.') };
  if (name === 'read_file') return { path: short(args.path), ...(typeof args.maxBytes === 'number' ? { maxBytes: args.maxBytes } : {}) };
  if (name === 'write_file') {
    const bytes = typeof args.content === 'string' ? Buffer.byteLength(args.content, 'utf8') : 0;
    return { path: short(args.path), bytes };
  }
  if (name === 'run_command') {
    return {
      command: short(args.command, 160),
      ...(typeof args.timeoutSeconds === 'number' ? { timeoutSeconds: args.timeoutSeconds } : {}),
    };
  }
  return {};
}

export async function executeWorkspaceTool(params: {
  name: string;
  args: Record<string, unknown>;
  sharedDir: string;
  companyId: string;
  runId: string;
  step: number;
  sandboxImage: string;
  remainingMs: number;
  signal: AbortSignal;
  touchedFiles: Set<string>;
  runCommand?: ToolCommandRunner;
}): Promise<ToolExecutionResult> {
  const { name, args, sharedDir, companyId, runId, step, sandboxImage, remainingMs, signal, touchedFiles } = params;
  try {
    if (name === 'list_files') {
      const target = resolveSafeWorkspacePath(sharedDir, typeof args.path === 'string' ? args.path : '', { allowRoot: true });
      if (!existsSync(target.absPath)) {
        return { success: false, output: `Error: directory not found: ${target.relPath || '.'}`, summary: 'directory not found' };
      }
      const st = statSync(target.absPath);
      if (!st.isDirectory()) {
        return { success: false, output: `Error: not a directory: ${target.relPath}`, summary: 'not a directory' };
      }
      const rootReal = realpathSync(sharedDir);
      const list = listFilesRecursive(rootReal, target.absPath);
      const text = list.length === 0
        ? '(workspace is empty)'
        : list.map((e) => (e.kind === 'dir' ? e.path : `${e.path} (${e.size} B)`)).join('\n');
      return {
        success: true,
        output: text,
        summary: `${list.length} entries`,
      };
    }

    if (name === 'read_file') {
      if (typeof args.path !== 'string' || !args.path.trim()) {
        return { success: false, output: 'Error: "path" must be a non-empty string', summary: 'invalid path' };
      }
      const target = resolveSafeWorkspacePath(sharedDir, args.path);
      if (!existsSync(target.absPath)) {
        return { success: false, output: `Error: file not found: ${target.relPath}`, summary: 'file not found' };
      }
      const st = statSync(target.absPath);
      if (!st.isFile()) {
        return { success: false, output: `Error: not a regular file: ${target.relPath}`, summary: 'not a file' };
      }
      const maxBytes = typeof args.maxBytes === 'number' && Number.isFinite(args.maxBytes)
        ? Math.max(1, Math.min(MAX_READ_BYTES, Math.floor(args.maxBytes)))
        : MAX_READ_BYTES;
      const toRead = Math.min(st.size, maxBytes);
      const buf = Buffer.alloc(toRead);
      const fd = openSync(target.absPath, 'r');
      try {
        if (toRead > 0) readSync(fd, buf, 0, toRead, 0);
      } finally {
        closeSync(fd);
      }
      const text = buf.toString('utf8');
      const truncated = st.size > maxBytes;
      const out = truncated ? `${text}\n...[truncated, total ${st.size} bytes]` : text;
      return {
        success: true,
        output: out,
        summary: `read ${toRead} B${truncated ? ' (truncated)' : ''}`,
      };
    }

    if (name === 'write_file') {
      if (typeof args.path !== 'string' || !args.path.trim()) {
        return { success: false, output: 'Error: "path" must be a non-empty string', summary: 'invalid path' };
      }
      if (typeof args.content !== 'string') {
        return { success: false, output: 'Error: "content" must be a string', summary: 'invalid content' };
      }
      const byteLen = Buffer.byteLength(args.content, 'utf8');
      if (byteLen > MAX_WRITE_BYTES) {
        return {
          success: false,
          output: `Error: file content exceeds limit (${byteLen} > ${MAX_WRITE_BYTES} bytes)`,
          summary: 'file too large',
        };
      }
      const target = resolveSafeWorkspacePath(sharedDir, args.path, { forbidSymlinkTarget: true });
      const { uid, gid } = companyUidGid(companyId);
      const parent = dirname(target.absPath);
      const rootReal = realpathSync(sharedDir);
      if (parent !== rootReal) {
        mkdirSync(parent, { recursive: true, mode: 0o700 });
        // Apply company ownership to created parent directories inside sharedDir.
        let cur = parent;
        while (cur.startsWith(rootReal + sep)) {
          safeChown(cur, uid, gid);
          cur = dirname(cur);
        }
      }
      writeFileSync(target.absPath, args.content, { encoding: 'utf8', mode: 0o640 });
      chmodSync(target.absPath, 0o640);
      safeChown(target.absPath, uid, gid);
      touchedFiles.add(target.relPath);
      return {
        success: true,
        output: `Wrote ${byteLen} bytes to ${target.relPath}`,
        summary: `wrote ${byteLen} B to ${target.relPath}`,
      };
    }

    if (name === 'run_command') {
      if (typeof args.command !== 'string' || !args.command.trim()) {
        return { success: false, output: 'Error: "command" must be a non-empty string', summary: 'invalid command' };
      }
      const requestedSec = typeof args.timeoutSeconds === 'number' && Number.isFinite(args.timeoutSeconds)
        ? Math.max(1, Math.min(60, Math.floor(args.timeoutSeconds)))
        : 30;
      const timeoutMs = Math.max(1000, Math.min(requestedSec * 1000, remainingMs));
      const runner = params.runCommand ?? runDockerToolCommand;
      const res = await runner({
        companyId,
        runId,
        step,
        sharedDir,
        command: args.command,
        timeoutMs,
        image: sandboxImage,
        signal,
      });
      const parts = [`exitCode: ${res.exitCode ?? 'null'}${res.timedOut ? ' (timed out)' : ''}`];
      if (res.stdout.trim()) parts.push(`stdout:\n${res.stdout}`);
      if (res.stderr.trim()) parts.push(`stderr:\n${res.stderr}`);
      const passed = !res.timedOut && res.exitCode === 0;
      return {
        success: passed,
        output: parts.join('\n'),
        summary: res.timedOut ? 'timed out' : `exit ${res.exitCode ?? 'null'}`,
      };
    }

    return { success: false, output: `Error: unknown tool "${name}"`, summary: 'unknown tool' };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { success: false, output: `Error: ${msg}`, summary: msg.slice(0, 100) };
  }
}

// ── Read-only workspace access for the Uprava UI (artifacts) ──

export const WORKSPACE_TREE_MAX_FILES = 500;
export const WORKSPACE_FILE_MAX_BYTES = 256 * 1024;

export interface WorkspaceTreeEntry { path: string; size: number; mtime: string }

/** Recursive list of regular files under the shared company workspace (skips .git / node_modules and symlinks), max 500 files. */
export function listWorkspaceTree(sharedDir: string, maxFiles = WORKSPACE_TREE_MAX_FILES): { items: WorkspaceTreeEntry[]; truncated: boolean } {
  const rootReal = realpathSync(resolve(sharedDir));
  const items: WorkspaceTreeEntry[] = [];
  let truncated = false;
  const stack = [rootReal];
  while (stack.length > 0) {
    const dir = stack.pop()!;
    let children: string[];
    try { children = readdirSync(dir).sort(); } catch { continue; }
    for (const name of children) {
      if (name === '.git' || name === 'node_modules') continue;
      const full = join(dir, name);
      let st;
      try { st = lstatSync(full); } catch { continue; }
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) { stack.push(full); continue; }
      if (!st.isFile()) continue;
      if (items.length >= maxFiles) { truncated = true; break; }
      items.push({ path: relative(rootReal, full).replace(/\\/g, '/'), size: st.size, mtime: st.mtime.toISOString() });
    }
    if (truncated) break;
  }
  return { items: items.sort((a, b) => a.path.localeCompare(b.path)), truncated };
}

export class WorkspaceReadError extends Error {
  constructor(readonly status: 400 | 404 | 413 | 415, message: string) { super(message); }
}

/** Reads a UTF-8 text file from the shared workspace through resolveSafeWorkspacePath; files above 256 KB are rejected. */
export function readWorkspaceTextFile(sharedDir: string, rawPath: string | undefined, maxBytes = WORKSPACE_FILE_MAX_BYTES): { path: string; content: string; size: number; mtime: string } {
  let target: { absPath: string; relPath: string };
  try {
    target = resolveSafeWorkspacePath(sharedDir, rawPath);
  } catch (e) {
    throw new WorkspaceReadError(400, e instanceof Error ? e.message : String(e));
  }
  if (!existsSync(target.absPath)) throw new WorkspaceReadError(404, 'file not found');
  const st = statSync(target.absPath);
  if (!st.isFile()) throw new WorkspaceReadError(400, 'not a file');
  if (st.size > maxBytes) throw new WorkspaceReadError(413, `file is larger than ${maxBytes} bytes`);
  const buf = readFileSync(target.absPath);
  if (buf.includes(0)) throw new WorkspaceReadError(415, 'binary file');
  let content: string;
  try { content = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { throw new WorkspaceReadError(415, 'file is not valid UTF-8'); }
  return { path: target.relPath, content, size: st.size, mtime: st.mtime.toISOString() };
}

// ── Internal company pipeline tools (design -> development -> internal QA -> director review) ──

export interface InternalCompanyApiConfig {
  /** Uprava core base URL, e.g. http://uprava-api:3000 */
  baseUrl: string;
  /** Shared runner bearer (RUNNER_API_TOKEN). */
  token: string;
  fetch?: typeof fetch;
}

export const INTERNAL_COMPANY_TOOL_NAMES = [
  'list_company_team', 'list_internal_tasks', 'create_internal_task', 'update_internal_task', 'handoff_task', 'submit_release_candidate',
] as const;

const TASK_STAGE_ENUM = ['design', 'development', 'internal_qa', 'director_review', 'ready_for_acceptance', 'done'];
const TASK_STATUS_ENUM = ['open', 'in_progress', 'in_review', 'changes_requested', 'approved', 'blocked'];

export const INTERNAL_COMPANY_TOOL_DEFINITIONS: AgentToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'list_company_team',
      description: 'List the employees of your company (id, name, role, status, description) to find colleagues for handing over work.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_internal_tasks',
      description: 'List internal company tasks (design, development, internal QA, director review) with stage, status, assignee and artifacts.',
      parameters: {
        type: 'object',
        properties: {
          stage: { type: 'string', enum: TASK_STAGE_ENUM },
          status: { type: 'string', enum: TASK_STATUS_ENUM },
          assignedToMe: { type: 'boolean', description: 'Only tasks assigned to you.' },
          includeDone: { type: 'boolean', description: 'Include finished tasks (default false).' },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_internal_task',
      description: 'Create an internal company task (e.g. designer creates an implementation task for developers) and optionally assign it to a colleague.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          description: { type: 'string' },
          stage: { type: 'string', enum: TASK_STAGE_ENUM },
          assignedAgentId: { type: 'string', description: 'Employee id from list_company_team.' },
          artifactPaths: { type: 'array', items: { type: 'string' }, description: 'Workspace paths of related artifacts (designs, specs).' },
          acceptanceCriteria: { type: 'string' },
        },
        required: ['title'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_internal_task',
      description: 'Update an internal task: status, stage, description, artifacts, review notes.',
      parameters: {
        type: 'object',
        properties: {
          taskId: { type: 'string' },
          title: { type: 'string' },
          description: { type: 'string' },
          stage: { type: 'string', enum: TASK_STAGE_ENUM },
          status: { type: 'string', enum: TASK_STATUS_ENUM },
          artifactPaths: { type: 'array', items: { type: 'string' } },
          acceptanceCriteria: { type: 'string' },
          reviewNotes: { type: 'string' },
          note: { type: 'string', description: 'Short note for the task history.' },
        },
        required: ['taskId'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'handoff_task',
      description: 'Hand a task over to a colleague: changes assignee and stage, records the handoff and wakes the colleague up to continue the work. Limited to 8 handoffs per task.',
      parameters: {
        type: 'object',
        properties: {
          taskId: { type: 'string' },
          toAgentId: { type: 'string', description: 'Employee id from list_company_team.' },
          stage: { type: 'string', enum: TASK_STAGE_ENUM },
          status: { type: 'string', enum: TASK_STATUS_ENUM },
          note: { type: 'string', description: 'What was done and what the colleague must do next.' },
          artifactPaths: { type: 'array', items: { type: 'string' } },
        },
        required: ['taskId', 'toAgentId'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'submit_release_candidate',
      description: 'Director (ceo) only: accept the internally tested result and mark the task as ready for external acceptance.',
      parameters: {
        type: 'object',
        properties: {
          taskId: { type: 'string' },
          note: { type: 'string', description: 'Director summary of the release candidate.' },
        },
        required: ['taskId'],
        additionalProperties: false,
      },
    },
  },
];

export const isInternalCompanyTool = (name: string): boolean => (INTERNAL_COMPANY_TOOL_NAMES as readonly string[]).includes(name);

/** Calls the Uprava internal company API on behalf of the running agent. */
export async function executeInternalCompanyTool(params: {
  name: string;
  args: Record<string, unknown>;
  api: InternalCompanyApiConfig;
  execCompanyId: string;
  execAgentId: string;
  runId: string;
  signal?: AbortSignal;
}): Promise<ToolExecutionResult> {
  const { name, args, api } = params;
  const base = `${api.baseUrl.replace(/\/+$/, '')}/api/v1/internal/companies/${encodeURIComponent(params.execCompanyId)}`;
  const ctx = { actorExecAgentId: params.execAgentId, runId: params.runId };
  const taskId = typeof args.taskId === 'string' ? args.taskId.trim() : '';
  let method = 'GET';
  let url = '';
  let body: Record<string, unknown> | undefined;
  const pick = (keys: string[]) => Object.fromEntries(keys.filter((k) => args[k] !== undefined).map((k) => [k, args[k]]));
  switch (name) {
    case 'list_company_team':
      url = `${base}/team`;
      break;
    case 'list_internal_tasks': {
      const qs = new URLSearchParams();
      if (typeof args.stage === 'string') qs.set('stage', args.stage);
      if (typeof args.status === 'string') qs.set('status', args.status);
      if (args.assignedToMe === true) qs.set('assignedExecAgentId', params.execAgentId);
      if (args.includeDone !== true) qs.set('openOnly', 'true');
      url = `${base}/tasks${qs.toString() ? `?${qs}` : ''}`;
      break;
    }
    case 'create_internal_task':
      method = 'POST';
      url = `${base}/tasks`;
      body = { ...pick(['title', 'description', 'stage', 'assignedAgentId', 'artifactPaths', 'acceptanceCriteria']), ...ctx };
      break;
    case 'update_internal_task':
      if (!taskId) return { success: false, output: 'Error: "taskId" is required', summary: 'missing taskId' };
      method = 'PATCH';
      url = `${base}/tasks/${encodeURIComponent(taskId)}`;
      body = { ...pick(['title', 'description', 'stage', 'status', 'artifactPaths', 'acceptanceCriteria', 'reviewNotes', 'note']), ...ctx };
      break;
    case 'handoff_task':
      if (!taskId) return { success: false, output: 'Error: "taskId" is required', summary: 'missing taskId' };
      method = 'POST';
      url = `${base}/tasks/${encodeURIComponent(taskId)}/handoff`;
      body = { ...pick(['toAgentId', 'stage', 'status', 'note', 'artifactPaths']), ...ctx };
      break;
    case 'submit_release_candidate':
      if (!taskId) return { success: false, output: 'Error: "taskId" is required', summary: 'missing taskId' };
      method = 'POST';
      url = `${base}/tasks/${encodeURIComponent(taskId)}/submit-release`;
      body = { ...pick(['note']), ...ctx };
      break;
    default:
      return { success: false, output: `Error: unknown tool "${name}"`, summary: 'unknown tool' };
  }
  const f = api.fetch ?? fetch;
  try {
    const res = await f(url, {
      method,
      headers: { authorization: `Bearer ${api.token}`, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: params.signal,
    });
    const text = await res.text();
    let data: unknown = text;
    try { data = JSON.parse(text); } catch { /* keep text */ }
    const out = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
    const clipped = out.length > 16_000 ? out.slice(0, 16_000) + '\n… [truncated]' : out;
    if (res.status >= 200 && res.status < 300) return { success: true, output: clipped, summary: `${name} succeeded` };
    const code = (data as { error?: { code?: string } })?.error?.code ?? `HTTP ${res.status}`;
    return { success: false, output: `Error (${code}): ${clipped}`, summary: `${name} failed: ${code}` };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { success: false, output: `Error: Uprava API unavailable: ${msg}`, summary: 'uprava api unavailable' };
  }
}
