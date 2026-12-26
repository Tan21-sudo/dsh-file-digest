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
    storage: { backend: { get: () => ({ kv: { open: async () => unit } }) } },
    agentDefaultModel: { currentSelection: () => ({ provider: 'fake', model: 'fake' }) },
    llm: fakeLlm,
    workingDirectory: { get: () => rootRef.root },
    tools: { register: (t) => { registered.push(t); return () => {}; } },
    debounce: (fn) => { armed = fn; const d = () => {}; d.dispose = () => { debounceDisposed = true; }; return d; },
    effect: (fn) => { disposers.push(fn()); },
    on: (ev, fn) => { handlers[ev] = fn; return () => { delete handlers[ev]; }; },
    logger: { warn: () => {} },
  };
  return {
    ctx, handlers, registered, disposers,
    armed: () => armed,
    debounceDisposed: () => debounceDisposed,
    closed: () => closed,
  };
}

const flush = () => new Promise((r) => setTimeout(r, 25));

function writeResult(f, root, file) {
  f.handlers['tools/result'](
    { name: 'write', arguments: { file_path: join(root, file) }, agent: { session: {} } },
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
    { name: 'write', arguments: { file_path: join(root, 'a.md') }, agent: { session: {} } },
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
