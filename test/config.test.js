import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeConfig } from '../src/config.js';

test('defaults', () => {
  const c = normalizeConfig({});
  assert.equal(c.idleMs, 300000);
  assert.equal(c.docName, '文件说明.md');
  assert.equal(c.language, 'en');
  assert.deepEqual(c.models, []);
  assert.deepEqual(c.folderIndexDirs, []);
  assert.ok(c.excludeFiles.includes('文件说明.md'));
  assert.ok(c.textExtensions.includes('md'));
});

test('overrides replace, not merge', () => {
  const c = normalizeConfig({ idleMs: 1000, textExtensions: ['md'], folderIndexDirs: ['对话/*'], language: 'zh' });
  assert.equal(c.idleMs, 1000);
  assert.deepEqual(c.textExtensions, ['md']);
  assert.deepEqual(c.folderIndexDirs, ['对话/*']);
  assert.equal(c.language, 'zh');
});

test('idleMs coerced, invalid falls back', () => {
  assert.equal(normalizeConfig({ idleMs: '5000' }).idleMs, 5000);
  assert.equal(normalizeConfig({ idleMs: -1 }).idleMs, 300000);
});
