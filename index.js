import { relative, sep, isAbsolute } from 'node:path';
import { normalizeConfig } from './src/config.js';
import { labelsFor } from './src/document.js';
import { openRegistry } from './src/registry.js';
import { runUpdate } from './src/scan.js';
import { extractWritePaths } from './src/paths.js';
import { catalogTool } from './src/tool.js';

export const inject = ['tools', 'storage', 'workingDirectory', 'agentDefaultModel', 'llm'];

export function apply(ctx, rawConfig) {
  const cfg = normalizeConfig(rawConfig);
  const labels = labelsFor(cfg.language);
  const log = ctx.logger ?? console;
  const states = new Map();

  async function ensureWorkspace(root) {
    let st = states.get(root);
    if (!st) {
      const registry = await openRegistry(ctx, root);
      st = { registry, pending: new Set(), queue: Promise.resolve() };
      st.run = (job) => {
        st.queue = st.queue.then(job).catch((e) => {
          log.warn?.('file-digest: update failed', e?.message ?? e);
        });
        return st.queue;
      };
      st.debounce = ctx.debounce(() => fireUpdate(root), cfg.idleMs);
      states.set(root, st);
    }
    return st;
  }

  function fireUpdate(root) {
    const st = states.get(root);
    if (!st) return Promise.resolve();
    const pending = new Set(st.pending);
    st.pending.clear();
    return st.run(() => runUpdate(ctx, cfg, st.registry, root, labels, pending));
  }

  function onResult(exec, result) {
    if (result.isError) return;
    let root;
    try {
      root = ctx.workingDirectory.get(exec.agent.session);
    } catch {
      return;
    }
    if (!root) return;
    const paths = extractWritePaths(exec.name, exec.arguments, cfg);
    const isExtra = cfg.extraTriggerTools.includes(exec.name);
    if (paths.length === 0 && !isExtra) return;
    void (async () => {
      const st = await ensureWorkspace(root);
      for (const p of paths) {
        const rel = (isAbsolute(p) ? relative(root, p) : p).split(sep).join('/');
        if (rel && !rel.startsWith('..')) st.pending.add(rel);
      }
      st.debounce();
    })().catch((e) => log.warn?.('file-digest: observe failed', e?.message ?? e));
  }

  ctx.effect(() => {
    const offResult = ctx.on('tools/result', onResult);
    const disposeTool = ctx.tools.register(catalogTool({ ctx, cfg, labels, ensureWorkspace }));
    return () => {
      offResult();
      disposeTool();
      for (const st of states.values()) {
        st.debounce.dispose?.();
        void st.registry.close();
      }
      states.clear();
    };
  });
}
