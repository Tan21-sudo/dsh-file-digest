import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { catalogTool } from '../src/tool.js';
import { normalizeConfig } from '../src/config.js';
import { labelsFor } from '../src/document.js';

const zh = labelsFor('zh');
const cfg = normalizeConfig({ language: 'zh' });
const fakeLlm = { prepareCall: async () => ({ stream: async function* () { yield { type: 'text-delta', index: 0, text: '功能句' }; yield { type: 'finish', reason: { kind: 'stop' } }; } }) };

function fakeEnv(root) {
  const tables = {};
  const unit = {
    async loadAll() { return { tables, global: undefined }; },
    async putRecord(t, k, v) { (tables[t] ??= {})[k] = v; },
    async deleteRecord(t, k) { delete tables[t]?.[k]; },
    async deleteRecords(t, ks) { for (const k of ks) delete tables[t]?.[k]; },
    async setGlobal() {}, async close() {},
  };
  let debounceCalls = 0;
  const st = { registry: null, pending: new Set(), queue: Promise.resolve() };
  st.run = (job) => { st.queue = st.queue.then(job); return st.queue; };
  st.debounce = () => { debounceCalls++; };
  const ctx = {
    storage: { backend: { get: () => ({ kv: { open: async () => unit } }) } },
    agentDefaultModel: { currentSelection: () => ({ provider: 'fake', model: 'fake' }) },
    llm: fakeLlm,
    agents: { get: (id) => (id === 'a1' ? { session: { id: 'a1' } } : undefined) },
    workingDirectory: { get: (s) => { if (!s) throw new Error('no session'); return root; } },
  };
  const ensureWorkspace = async () => {
    if (!st.registry) {
      const { openRegistry } = await import('../src/registry.js');
      st.registry = await openRegistry(ctx, root);
    }
    return st;
  };
  return { ctx, st, ensureWorkspace, debounceCalls: () => debounceCalls };
}

test('I7: parameters is a JSON Schema object', () => {
  const t = catalogTool({ ctx: {}, cfg, labels: zh, ensureWorkspace: async () => ({}) });
  assert.equal(t.parameters.type, 'object');
  assert.ok(t.parameters.properties.dir);
  assert.equal(t.parameters.additionalProperties, false);
});

test('I8: dir escaping the workspace is rejected without scanning', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fd-'));
  const env = fakeEnv(root);
  const t = catalogTool({ ctx: env.ctx, cfg, labels: zh, ensureWorkspace: env.ensureWorkspace });
  for (const dir of ['../../x', 'a/../../b', 'C:\\windows']) {
    const r = await t.execute({ dir }, { agent: { id: 'a1' } });
    assert.equal(r.added, 0);
    assert.ok(r.failed.length > 0, `rejected: ${dir}`);
  }
});

test('I6: execute resets the quiet timer', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fd-'));
  await writeFile(join(root, 'a.md'), 'x');
  const env = fakeEnv(root);
  const t = catalogTool({ ctx: env.ctx, cfg, labels: zh, ensureWorkspace: env.ensureWorkspace });
  const r = await t.execute({}, { agent: { id: 'a1' } });
  assert.equal(r.added, 1);
  assert.ok(env.debounceCalls() >= 1, 'timer reset after scan');
});

test('execute resolves session from agent id reference', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fd-'));
  await writeFile(join(root, 'a.md'), 'x');
  const env = fakeEnv(root);
  const t = catalogTool({ ctx: env.ctx, cfg, labels: zh, ensureWorkspace: env.ensureWorkspace });
  const r = await t.execute({}, { agent: { id: 'a1' } });
  assert.equal(r.added, 1);
});
