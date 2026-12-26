import { relative, sep, isAbsolute } from 'node:path';
import { normalizeConfig } from './src/config.js';
import { labelsFor } from './src/document.js';
import { openRegistry } from './src/registry.js';
import { runUpdate, isTrackable } from './src/scan.js';
import { extractWritePaths } from './src/paths.js';
import { catalogTool } from './src/tool.js';

export const inject = ['tools', 'storage', 'workingDirectory', 'agentDefaultModel', 'llm', 'agents', 'timer'];

export function apply(ctx, rawConfig) {
  const cfg = normalizeConfig(rawConfig);
  const labels = labelsFor(cfg.language);
  const log = ctx.logger ?? console;
  const states = new Map();

  function ensureWorkspace(root) {
    let entry = states.get(root);
    if (!entry) {
      entry = { st: null, promise: null };
      entry.promise = (async () => {
        const registry = await openRegistry(ctx, root);
        const st = { registry, pending: new Set(), queue: Promise.resolve() };
        st.run = (job) => {
          st.queue = st.queue.then(job).catch((e) => {
            log.warn?.('file-digest: update failed', e?.message ?? e);
          });
          return st.queue;
        };
        st.debounce = ctx.debounce(() => fireUpdate(root), cfg.idleMs);
        entry.st = st;
        return st;
      })();
      states.set(root, entry);
    }
    return entry.promise;
  }

  function fireUpdate(root) {
    const st = states.get(root)?.st;
    if (!st) return Promise.resolve();
    const pending = new Set(st.pending);
    st.pending.clear();
    return st.run(() => runUpdate(ctx, cfg, st.registry, root, labels, pending));
  }

  function onResult(exec, result) {
    if (result.isError) return;
    const agentId = exec?.agent?.id;
    if (!agentId) return;
    const session = ctx.agents?.get(agentId)?.session;
    if (!session) return;
    let root;
    try {
      root = ctx.workingDirectory.get(session);
    } catch {
      return;
    }
    if (!root) return;
    const paths = extractWritePaths(exec.name, exec.arguments, cfg);
    const isExtra = cfg.extraTriggerTools.includes(exec.name);
    const rels = paths
      .map((p) => (isAbsolute(p) ? relative(root, p) : p).split(sep).join('/'))
      .filter((rel) => rel && !rel.startsWith('..') && isTrackable(rel, cfg));
    if (rels.length === 0 && !isExtra) return;
    void (async () => {
      const st = await ensureWorkspace(root);
      for (const rel of rels) st.pending.add(rel);
      st.debounce();
    })().catch((e) => log.warn?.('file-digest: observe failed', e?.message ?? e));
  }

  ctx.effect(() => {
    const offResult = ctx.on('tools/result', onResult);
    const disposeTool = ctx.tools.register(catalogTool({ ctx, cfg, labels, ensureWorkspace }));
    return () => {
      offResult();
      disposeTool();
      for (const entry of states.values()) {
        if (entry.st) {
          entry.st.debounce.dispose?.();
          void entry.st.registry.close();
        } else {
          entry.promise
            .then((st) => {
              st.debounce.dispose?.();
              void st.registry.close();
            })
            .catch(() => {});
        }
      }
      states.clear();
    };
  });
}
