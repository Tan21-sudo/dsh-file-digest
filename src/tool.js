import { isAbsolute } from 'node:path';
import { runCatalog } from './scan.js';

const EMPTY = { added: 0, updated: 0, skipped: 0, failed: [] };

function invalidDir(dir) {
  if (typeof dir !== 'string') return true;
  if (isAbsolute(dir)) return true;
  return dir.split(/[\\/]/).some((segment) => segment === '..');
}

/**
 * Model tool: on-demand full catalog of workspace text files, merged into
 * the root and folder indexes. Serialized on the workspace's update queue;
 * resets the quiet timer afterwards.
 */
export function catalogTool({ ctx, cfg, labels, ensureWorkspace }) {
  return {
    name: 'workspace_catalog',
    description:
      'Scan workspace text files and merge one-line function summaries into the file digest indexes (workspace root and configured folder indexes). Use when the user asks to identify or catalog workspace files. Binary files are never listed; unchanged files are not re-summarized.',
    parameters: {
      type: 'object',
      properties: {
        dir: {
          type: 'string',
          description: '可选，相对工作区根的子目录；缺省扫描整个工作区。不允许绝对路径或 .. 越界。',
        },
      },
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          added: { type: 'number' },
          updated: { type: 'number' },
          skipped: { type: 'number' },
          failed: {
            type: 'array',
            items: {
              type: 'object',
              properties: { path: { type: 'string' }, reason: { type: 'string' } },
            },
          },
        },
      },
      render(args, value) {
        return [{
          type: 'text',
          text: `workspace_catalog: added=${value.added} updated=${value.updated} skipped=${value.skipped} failed=${value.failed.length}`,
        }];
      },
    },
    async execute(args, exec) {
      const dir = args?.dir;
      if (dir !== undefined && dir !== '' && invalidDir(dir)) {
        return { ...EMPTY, failed: [{ path: String(dir), reason: 'dir must be a relative path within the workspace' }] };
      }
      const agentId = exec?.agent?.id;
      const session = agentId ? ctx.agents?.get(agentId)?.session : exec?.agent?.session;
      if (!session) {
        return { ...EMPTY, failed: [{ path: '(session)', reason: 'no session for this tool call' }] };
      }
      const root = ctx.workingDirectory.get(session);
      const st = await ensureWorkspace(root);
      const result = await st.run(async () => {
        try {
          return await runCatalog(ctx, cfg, st.registry, root, labels, dir || undefined);
        } catch (e) {
          return { ...EMPTY, failed: [{ path: dir ?? '(root)', reason: String(e?.message ?? e) }] };
        }
      });
      st.debounce();
      return result ?? EMPTY;
    },
  };
}
