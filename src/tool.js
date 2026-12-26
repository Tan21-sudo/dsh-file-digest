import { runCatalog } from './scan.js';

/**
 * Model tool: on-demand full catalog of workspace text files, merged into
 * the root and folder indexes. Serialized on the workspace's update queue.
 */
export function catalogTool({ ctx, cfg, labels, ensureWorkspace }) {
  return {
    name: 'workspace_catalog',
    description:
      'Scan workspace text files and merge one-line function summaries into the file digest indexes (workspace root and configured folder indexes). Use when the user asks to identify or catalog workspace files. Binary files are never listed; unchanged files are not re-summarized.',
    parameters: {
      dir: {
        type: 'string',
        description: '可选，相对工作区根的子目录；缺省扫描整个工作区',
      },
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
      const root = ctx.workingDirectory.get(exec.agent.session);
      const st = await ensureWorkspace(root);
      return st.run(async () => {
        try {
          return await runCatalog(ctx, cfg, st.registry, root, labels, args?.dir);
        } catch (e) {
          return {
            added: 0,
            updated: 0,
            skipped: 0,
            failed: [{ path: args?.dir ?? '(root)', reason: String(e?.message ?? e) }],
          };
        }
      });
    },
  };
}
