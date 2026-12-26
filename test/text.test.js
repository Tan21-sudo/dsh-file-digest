import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isTextFile, readTextSample } from '../src/text.js';
import { normalizeConfig } from '../src/config.js';

const cfg = normalizeConfig({});

test('extension whitelist', () => {
  assert.ok(isTextFile('a.md', cfg));
  assert.ok(isTextFile('A.PY', cfg));
  assert.ok(!isTextFile('a.docx', cfg));
  assert.ok(!isTextFile('noext', cfg));
});

test('utf8 sample and stable hash', async () => {
  const d = await mkdtemp(join(tmpdir(), 'fd-'));
  const p = join(d, 'a.txt');
  await writeFile(p, 'hello');
  const r1 = await readTextSample(p, cfg);
  const r2 = await readTextSample(p, cfg);
  assert.equal(r1.sample, 'hello');
  assert.equal(r1.hash, r2.hash);
  assert.match(r1.hash, /^[0-9a-f]{64}$/);
});

test('utf16 content returns null', async () => {
  const d = await mkdtemp(join(tmpdir(), 'fd-'));
  const p = join(d, 'a.json');
  await writeFile(p, Buffer.from('fffe7b007d00', 'hex'));
  assert.equal(await readTextSample(p, cfg), null);
});

test('oversize truncates to headBytes', async () => {
  const d = await mkdtemp(join(tmpdir(), 'fd-'));
  const p = join(d, 'big.txt');
  await writeFile(p, 'x'.repeat(cfg.maxFileBytes + 10));
  const r = await readTextSample(p, cfg);
  assert.equal(r.sample.length, cfg.headBytes);
});

test('missing file returns null', async () => {
  assert.equal(await readTextSample(join(tmpdir(), 'fd-nope.txt'), cfg), null);
});
