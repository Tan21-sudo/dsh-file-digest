import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply } from '../index.js';

const fakeLlm = { prepareCall: async () => ({ stream: async function* () { yield { type: 'text-delta', index: 0, text: '功能句' }; yield { type: 'finish', reason: { kind: 'stop' } }; } }) };

function makeFakeCtx(rootRef) {
  const tables = {};
  let closed = false;
  let openCount = 0;
  const unit = {
    async loadAll() { return { tables, global: undefined }; },
    async putRecord(t, k, v) { (tables[t] ??= {})[k] = v; },
    async deleteRecord(t, k) { delete tables[t]?.[k]; },
    async deleteRecords(t, ks) { for (const k of ks) delete tables[t]?.[k]; },
    async setGlobal() {}, async close() { closed = true; },
  };
  const handlers = {};
  const disposers = [];
  const registered = [];
  let armed = null;
  let debounceDisposed = false;
  const ctx = {
    storage: { backend: { get: () => ({ kv: { open: async () => { openCount++; return unit; } } }) } },
    agentDefaultModel: { currentSelection: () => ({ provider: 'fake', model: 'fake' }) },
    llm: fakeLlm,
    agents: { get: (id) => (id === 'a1' ? { id: 'a1', session: { id: 'a1' } } : undefined) },
    workingDirectory: { get: (session) => { if (!session) throw new Error('no session'); return rootRef.root; } },
    tools: { register: (t) => { registered.push(t); return () => {}; } },
    debounce: (fn) => { armed = fn; const d = () => {}; d.dispose = () => { debounceDisposed = true; }; return d; },
    effect: (fn) => { disposers.push(fn()); },
    on: (ev, fn) => { handlers[ev] = fn; return () => { delete handlers[ev]; }; },
    logger: { warn: () => {} },
  };
  return {
    ctx, handlers, registered, disposers, tables,
    armed: () => armed,
    debounceDisposed: () => debounceDisposed,
    closed: () => closed,
    openCount: () => openCount,
  };
}

const flush = () => new Promise((r) => setTimeout(r, 25));

function writeResult(f, root, file, name = 'write') {
  f.handlers['tools/result'](
    { name, arguments: { file_path: join(root, file) }, agent: { id: 'a1' } },
    { isError: false },
  );
}

test('write result arms timer; fire summarizes and writes index', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fd-'));
  const f = makeFakeCtx({ root });
  apply(f.ctx, { language: 'zh', idleMs: 1000 });
  await writeFile(join(root, 'a.md'), 'hello');
  writeResult(f, root, 'a.md');
  await flush();
  assert.ok(f.armed(), 'timer armed');
  await f.armed()();
  const doc = await readFile(join(root, '文件说明.md'), 'utf8');
  assert.ok(doc.includes('a.md'));
  assert.ok(doc.includes('功能句'));
  assert.equal(f.registered[0].name, 'workspace_catalog');
});

test('failed result ignored', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fd-'));
  const f = makeFakeCtx({ root });
  apply(f.ctx, { language: 'zh' });
  f.handlers['tools/result'](
    { name: 'write', arguments: { file_path: join(root, 'a.md') }, agent: { id: 'a1' } },
    { isError: true },
  );
  await flush();
  assert.equal(f.armed(), null);
});

test('update failure does not throw; queue keeps working', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'fd-'));
  const blocker = join(tmp, 'blocker');
  await writeFile(blocker, 'x');
  const badRoot = join(blocker, 'sub');
  const goodRoot = join(tmp, 'good');
  await mkdir(goodRoot);
  const ref = { root: badRoot };
  const f = makeFakeCtx(ref);
  apply(f.ctx, { language: 'zh' });
  writeResult(f, badRoot, 'a.md');
  await flush();
  await f.armed()();
  ref.root = goodRoot;
  await writeFile(join(goodRoot, 'b.md'), 'y');
  writeResult(f, goodRoot, 'b.md');
  await flush();
  await f.armed()();
  const doc = await readFile(join(goodRoot, '文件说明.md'), 'utf8');
  assert.ok(doc.includes('b.md'));
});

test('dispose closes registry and disarms', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fd-'));
  const f = makeFakeCtx({ root });
  apply(f.ctx, { language: 'zh' });
  await writeFile(join(root, 'a.md'), 'x');
  writeResult(f, root, 'a.md');
  await flush();
  assert.ok(f.handlers['tools/result']);
  f.disposers[0]();
  assert.equal(f.handlers['tools/result'], undefined);
  assert.ok(f.debounceDisposed());
  assert.ok(f.closed());
});

test('I11: exec.agent is an {id} reference; session resolved via ctx.agents', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fd-'));
  const f = makeFakeCtx({ root });
  apply(f.ctx, { language: 'zh' });
  await writeFile(join(root, 'a.md'), 'x');
  f.handlers['tools/result'](
    { name: 'write', arguments: { file_path: join(root, 'a.md') }, agent: { id: 'a1' } },
    { isError: false },
  );
  await flush();
  assert.ok(f.armed(), 'timer armed despite exec.agent having no .session');
  await f.armed()();
  const doc = await readFile(join(root, '文件说明.md'), 'utf8');
  assert.ok(doc.includes('a.md'));
});

test('I5: concurrent first events open one registry and keep both pendings', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fd-'));
  const f = makeFakeCtx({ root });
  apply(f.ctx, { language: 'zh' });
  await writeFile(join(root, 'a.md'), '1');
  await writeFile(join(root, 'b.md'), '2');
  writeResult(f, root, 'a.md');
  writeResult(f, root, 'b.md');
  await flush();
  assert.equal(f.openCount(), 1, 'single kv open');
  await f.armed()();
  const doc = await readFile(join(root, '文件说明.md'), 'utf8');
  assert.ok(doc.includes('a.md'));
  assert.ok(doc.includes('b.md'));
});

test('I2: pending respects text whitelist and exclusions', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fd-'));
  const f = makeFakeCtx({ root });
  apply(f.ctx, { language: 'zh', excludeFiles: ['文件说明.md', 'README.md'] });
  writeResult(f, root, 'README.md');
  writeResult(f, root, 'node_modules/x.md');
  writeResult(f, root, 'LICENSE');
  writeResult(f, root, '.hid/y.md');
  writeResult(f, root, '文件说明.md');
  await flush();
  assert.equal(f.armed(), null, 'nothing trackable -> no timer');
});
