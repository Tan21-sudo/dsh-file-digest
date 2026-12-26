import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { walkTextFiles, renderAllIndexes, runCatalog, runUpdate } from '../src/scan.js';
import { openRegistry } from '../src/registry.js';
import { normalizeConfig } from '../src/config.js';
import { labelsFor } from '../src/document.js';

function fakeCtx() {
  const tables = {};
  const unit = {
    async loadAll() { return { tables, global: undefined }; },
    async putRecord(t, k, v) { (tables[t] ??= {})[k] = v; },
    async deleteRecord(t, k) { delete tables[t]?.[k]; },
    async deleteRecords(t, ks) { for (const k of ks) delete tables[t]?.[k]; },
    async setGlobal() {}, async close() {},
  };
  return {
    storage: { backend: { get: () => ({ kv: { open: async () => unit } }) } },
    agentDefaultModel: { currentSelection: () => ({ provider: 'fake', model: 'fake' }) },
  };
}

const zh = labelsFor('zh');
const fakeLlm = { prepareCall: async () => ({ stream: async function* () { yield { type: 'text-delta', index: 0, text: '功能句' }; yield { type: 'finish', reason: { kind: 'stop' } }; } }) };

test('walk skips hidden, excluded, binary, doc itself', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fd-'));
  await writeFile(join(root, 'a.md'), 'x');
  await writeFile(join(root, 'b.docx'), 'x');
  await writeFile(join(root, '文件说明.md'), 'x');
  await mkdir(join(root, '.hid')); await writeFile(join(root, '.hid', 'c.md'), 'x');
  await mkdir(join(root, 'node_modules')); await writeFile(join(root, 'node_modules', 'd.md'), 'x');
  const files = await walkTextFiles(root, normalizeConfig({}));
  assert.deepEqual(files, ['a.md']);
});

test('catalog writes root index and skips unchanged on rerun', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fd-'));
  await writeFile(join(root, 'a.md'), 'hello');
  const ctx = { ...fakeCtx(), llm: fakeLlm };
  const cfg = normalizeConfig({ language: 'zh' });
  const reg = await openRegistry(ctx, root);
  const r1 = await runCatalog(ctx, cfg, reg, root, zh);
  assert.equal(r1.added, 1);
  const doc = await readFile(join(root, '文件说明.md'), 'utf8');
  assert.ok(doc.includes('| a.md | 功能句 |'));
  const r2 = await runCatalog(ctx, cfg, reg, root, zh);
  assert.equal(r2.skipped, 1); assert.equal(r2.added, 0);
});

test('folder index gets its files, root loses them', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fd-'));
  await mkdir(join(root, '对话', 'c1'), { recursive: true });
  await writeFile(join(root, '对话', 'c1', 'a.md'), 'x');
  await writeFile(join(root, 'b.md'), 'y');
  const ctx = { ...fakeCtx(), llm: fakeLlm };
  const cfg = normalizeConfig({ language: 'zh', folderIndexDirs: ['对话/*'] });
  const reg = await openRegistry(ctx, root);
  await runCatalog(ctx, cfg, reg, root, zh);
  const folderDoc = await readFile(join(root, '对话', 'c1', '文件说明.md'), 'utf8');
  const rootDoc = await readFile(join(root, '文件说明.md'), 'utf8');
  assert.ok(folderDoc.includes('a.md'));
  assert.ok(!rootDoc.includes('a.md'));
  assert.ok(rootDoc.includes('b.md'));
});

test('runUpdate summarizes pending and follows moves', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fd-'));
  await writeFile(join(root, 'a.md'), 'v1');
  const ctx = { ...fakeCtx(), llm: fakeLlm };
  const cfg = normalizeConfig({ language: 'zh' });
  const reg = await openRegistry(ctx, root);
  await runUpdate(ctx, cfg, reg, root, zh, new Set(['a.md']));
  assert.equal(reg.get('a.md').summary, '功能句');
  await mkdir(join(root, 'sub'));
  const { rename } = await import('node:fs/promises');
  await rename(join(root, 'a.md'), join(root, 'sub', 'a.md'));
  await writeFile(join(root, 'sub', 'a.md'), 'v2');
  await runUpdate(ctx, cfg, reg, root, zh, new Set(['a.md']));
  assert.equal(reg.get('a.md'), undefined);
  assert.ok(reg.get('sub/a.md'));
});

test('I1: failed summary not cached; retried next scan', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fd-'));
  await writeFile(join(root, 'a.md'), 'hello');
  const failLlm = { prepareCall: async () => ({ stream: async function* () { yield { type: 'finish', reason: { kind: 'error', failure: { message: '限速', code: 'RATE' } } }; } }) };
  const ctx = { ...fakeCtx(), llm: failLlm };
  const cfg = normalizeConfig({ language: 'zh' });
  const reg = await openRegistry(ctx, root);
  await runCatalog(ctx, cfg, reg, root, zh);
  const rec = reg.get('a.md');
  assert.equal(rec.hash, null);
  assert.ok(rec.summary.startsWith('（总结失败：'));
  ctx.llm = fakeLlm;
  const r2 = await runCatalog(ctx, cfg, reg, root, zh);
  assert.equal(r2.updated, 1);
  assert.equal(reg.get('a.md').summary, '功能句');
  assert.ok(reg.get('a.md').hash);
});

test('I6: catalog prunes moved-away keys', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fd-'));
  await writeFile(join(root, 'a.md'), 'x');
  const ctx = { ...fakeCtx(), llm: fakeLlm };
  const cfg = normalizeConfig({ language: 'zh' });
  const reg = await openRegistry(ctx, root);
  await runCatalog(ctx, cfg, reg, root, zh);
  await mkdir(join(root, 'sub'));
  const { rename } = await import('node:fs/promises');
  await rename(join(root, 'a.md'), join(root, 'sub', 'a.md'));
  await runCatalog(ctx, cfg, reg, root, zh);
  assert.equal(reg.get('a.md'), undefined);
  assert.ok(reg.get('sub/a.md'));
});

test('I9: catalog adjudicates ambiguous keys when candidates narrow', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fd-'));
  await mkdir(join(root, 'x')); await mkdir(join(root, 'y'));
  await writeFile(join(root, 'x', 'd.md'), '1');
  await writeFile(join(root, 'y', 'd.md'), '2');
  const ctx = { ...fakeCtx(), llm: fakeLlm };
  const cfg = normalizeConfig({ language: 'zh' });
  const reg = await openRegistry(ctx, root);
  const { readTextSample } = await import('../src/text.js');
  const sample = await readTextSample(join(root, 'x', 'd.md'), cfg);
  await reg.put('d.md', { hash: sample.hash, summary: '原描述' });
  await reg.followMoves(root, cfg);
  assert.equal(reg.get('d.md').unknown, true);
  const { unlink } = await import('node:fs/promises');
  await unlink(join(root, 'y', 'd.md'));
  await runCatalog(ctx, cfg, reg, root, zh);
  assert.equal(reg.get('d.md'), undefined);
  const moved = reg.get('x/d.md');
  assert.ok(moved);
  assert.equal(moved.summary, '原描述');
  assert.ok(!moved.unknown);
});

test('I4: unreadable existing index is skipped, not overwritten', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fd-'));
  await mkdir(join(root, '文件说明.md'));
  await writeFile(join(root, 'a.md'), 'x');
  const ctx = { ...fakeCtx(), llm: fakeLlm };
  const cfg = normalizeConfig({ language: 'zh' });
  const reg = await openRegistry(ctx, root);
  await reg.put('a.md', { hash: 'h', summary: 's' });
  await renderAllIndexes(root, cfg, reg, zh);
  const { stat } = await import('node:fs/promises');
  const st = await stat(join(root, '文件说明.md'));
  assert.ok(st.isDirectory(), 'directory not clobbered');
});

test('I10: notes recovered from a moved copy, with notice', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fd-'));
  const { mergeDoc } = await import('../src/document.js');
  const original = mergeDoc(null, [], zh, new Date()) + '\n我的重要备注';
  await mkdir(join(root, 'sub'));
  await writeFile(join(root, 'sub', '文件说明.md'), original);
  await writeFile(join(root, 'a.md'), 'x');
  const ctx = { ...fakeCtx(), llm: fakeLlm };
  const cfg = normalizeConfig({ language: 'zh' });
  const reg = await openRegistry(ctx, root);
  await reg.put('a.md', { hash: 'h', summary: 's' });
  await renderAllIndexes(root, cfg, reg, zh);
  const doc = await readFile(join(root, '文件说明.md'), 'utf8');
  assert.ok(doc.includes('我的重要备注'));
  assert.ok(doc.includes('备注自旧副本恢复'));
});
