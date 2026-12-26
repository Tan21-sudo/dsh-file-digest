import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openRegistry, indexDirFor, matchPattern, walkAllFiles } from '../src/registry.js';
import { normalizeConfig } from '../src/config.js';

function fakeCtx() {
  const tables = {};
  const unit = {
    async loadAll() { return { tables, global: undefined }; },
    async putRecord(t, k, v) { (tables[t] ??= {})[k] = v; },
    async deleteRecord(t, k) { delete tables[t]?.[k]; },
    async deleteRecords(t, ks) { for (const k of ks) delete tables[t]?.[k]; },
    async setGlobal() {}, async close() {},
  };
  return { storage: { backend: { get: () => ({ kv: { open: async () => unit } }) } } };
}

test('put/get persist through kv', async () => {
  const reg = await openRegistry(fakeCtx(), '/w');
  await reg.put('a.md', { hash: 'h', summary: 's' });
  assert.deepEqual(reg.get('a.md'), { hash: 'h', summary: 's' });
  await reg.delete('a.md');
  assert.equal(reg.get('a.md'), undefined);
});

test('followMoves relinks single match', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fd-'));
  await mkdir(join(root, 'sub'));
  await writeFile(join(root, 'sub', 'a.md'), 'x');
  const reg = await openRegistry(fakeCtx(), root);
  await reg.put('a.md', { hash: 'h', summary: 's' });
  const r = await reg.followMoves(root, normalizeConfig({}));
  assert.deepEqual(r.moved, [{ from: 'a.md', to: 'sub/a.md' }]);
  assert.equal(reg.get('a.md'), undefined);
  assert.equal(reg.get('sub/a.md').summary, 's');
});

test('followMoves removes vanished, marks ambiguous', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fd-'));
  await mkdir(join(root, 'x')); await mkdir(join(root, 'y'));
  await writeFile(join(root, 'x', 'd.md'), '1');
  await writeFile(join(root, 'y', 'd.md'), '2');
  const reg = await openRegistry(fakeCtx(), root);
  await reg.put('gone.md', { hash: 'h', summary: 'g' });
  await reg.put('d.md', { hash: 'h', summary: 'd' });
  const r = await reg.followMoves(root, normalizeConfig({}));
  assert.deepEqual(r.removed, ['gone.md']);
  assert.deepEqual(r.ambiguous, ['d.md']);
  assert.equal(reg.get('d.md').unknown, true);
});

test('placement deepest match wins', () => {
  const cfg = normalizeConfig({ folderIndexDirs: ['对话/*'] });
  assert.equal(indexDirFor('对话/插件-11-30/代码/a.mjs', cfg), '对话/插件-11-30');
  assert.equal(indexDirFor('对话/插件-11-30/a.md', cfg), '对话/插件-11-30');
  assert.equal(indexDirFor('md/a.md', cfg), '');
  assert.equal(indexDirFor('a.md', cfg), '');
});

test('pattern segments', () => {
  assert.ok(matchPattern('对话/x', '对话/*'));
  assert.ok(!matchPattern('对话/x/y', '对话/*'));
  assert.ok(matchPattern('对话/x/y', '对话/**'));
});

test('walkAllFiles skips hidden and excluded dirs', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fd-'));
  await writeFile(join(root, 'a.md'), 'x');
  await mkdir(join(root, '.hid')); await writeFile(join(root, '.hid', 'b.md'), 'x');
  await mkdir(join(root, 'node_modules')); await writeFile(join(root, 'node_modules', 'c.md'), 'x');
  await mkdir(join(root, 'sub')); await writeFile(join(root, 'sub', 'd.txt'), 'x');
  const files = await walkAllFiles(root, normalizeConfig({}));
  assert.deepEqual(files, ['a.md', 'sub/d.txt']);
});

test('I3: unreadable root aborts followMoves without wiping the registry', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'fd-'));
  const blocker = join(tmp, 'blocker');
  await writeFile(blocker, 'x');
  const badRoot = join(blocker, 'sub');
  const reg = await openRegistry(fakeCtx(), badRoot);
  await reg.put('a.md', { hash: 'h', summary: 's' });
  await assert.rejects(() => reg.followMoves(badRoot, normalizeConfig({})));
  assert.deepEqual(reg.get('a.md'), { hash: 'h', summary: 's' });
});

test('I9: followMoves clears unknown when the file is present at its key', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fd-'));
  await writeFile(join(root, 'd.md'), 'x');
  const reg = await openRegistry(fakeCtx(), root);
  await reg.put('d.md', { hash: 'h', summary: 's', unknown: true });
  await reg.followMoves(root, normalizeConfig({}));
  assert.ok(!reg.get('d.md').unknown);
});

test('I12: kv unit and table names match the storage backend naming rules', async () => {
  let desc = null;
  const unit = {
    async loadAll() { return { tables: {}, global: undefined }; },
    async putRecord() {}, async deleteRecord() {}, async deleteRecords() {},
    async setGlobal() {}, async close() {},
  };
  const ctx = { storage: { backend: { get: () => ({ kv: { open: async (d) => { desc = d; return unit; } } }) } } };
  await openRegistry(ctx, 'C:/some/workspace');
  assert.ok(desc, 'descriptor captured');
  assert.match(desc.name, /^[a-z][a-z0-9_]*$/);
  for (const t of desc.tables) assert.match(t, /^[a-z][a-z0-9_]*$/);
});
