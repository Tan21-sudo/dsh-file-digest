import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, dirname, sep } from 'node:path';
import { isTextFile, readTextSample } from './text.js';
import { mergeDoc, disambiguate } from './document.js';
import { walkAllFiles, indexDirFor, matchPattern } from './registry.js';
import { summarizeSample } from './summarize.js';

/**
 * Whether a relative path may enter the tracking registry: no hidden or
 * excluded directory segments, whitelisted text extension, not an excluded
 * base name. Applied to agent-write pending paths as well as scan walks.
 */
export function isTrackable(rel, cfg) {
  const parts = rel.split('/');
  if (parts.some((p) => p.startsWith('.'))) return false;
  if (parts.some((p) => cfg.excludeDirs.includes(p))) return false;
  if (!isTextFile(rel, cfg)) return false;
  if (cfg.excludeFiles.includes(parts[parts.length - 1])) return false;
  return true;
}

/**
 * Text files under root (or a relative subdirectory), as sorted relative '/'
 * paths. Hidden/excluded directories, non-whitelisted extensions, and
 * excluded base names are skipped.
 */
export async function walkTextFiles(root, cfg, sub) {
  const base = sub ? join(root, sub) : root;
  const prefix = sub ? sub.split(sep).join('/') + '/' : '';
  const all = await walkAllFiles(base, cfg);
  return all
    .map((rel) => prefix + rel)
    .filter((rel) => isTextFile(rel, cfg) && !cfg.excludeFiles.includes(rel.split('/').pop()))
    .sort();
}

/**
 * Rewrite every affected index: the root, each directory owning tracked
 * files, and pattern-matched directories that already carry an index file.
 * Notes sections are preserved by mergeDoc.
 */
export async function renderAllIndexes(root, cfg, registry, labels) {
  const entries = [...registry.entries()];
  const names = disambiguate(entries.map(([rel]) => rel));
  const dirs = new Set(['']);
  for (const [rel] of entries) dirs.add(indexDirFor(rel, cfg));
  if (cfg.folderIndexDirs.length > 0) {
    const all = await walkAllFiles(root, cfg);
    for (const rel of all) {
      if (rel.split('/').pop() !== cfg.docName) continue;
      const idx = rel.lastIndexOf('/');
      if (idx < 0) continue;
      const dir = rel.slice(0, idx);
      if (cfg.folderIndexDirs.some((p) => matchPattern(dir, p))) dirs.add(dir);
    }
  }
  const now = new Date();
  for (const dir of dirs) {
    const own = entries
      .filter(([rel]) => indexDirFor(rel, cfg) === dir)
      .map(([rel, rec]) => ({
        name: names.get(rel),
        summary: rec.unknown ? rec.summary + labels.unknownTag : rec.summary,
      }));
    const docPath = join(root, dir, cfg.docName);
    const existing = await readFile(docPath, 'utf8').catch(() => null);
    const merged = mergeDoc(existing, own, labels, now);
    await mkdir(dirname(docPath), { recursive: true });
    await writeFile(docPath, merged);
  }
}

async function summarizeAndPut(ctx, cfg, registry, root, rel, labels, sample) {
  const summary = await summarizeSample(ctx, cfg, rel.split('/').pop(), sample, labels);
  await registry.put(rel, { hash: sample.hash, summary });
}

/**
 * On-demand full catalog: walk, hash-compare against the registry, summarize
 * new/changed files, then render all indexes. Unchanged files never re-call
 * the model.
 */
export async function runCatalog(ctx, cfg, registry, root, labels, sub) {
  const files = await walkTextFiles(root, cfg, sub);
  const result = { added: 0, updated: 0, skipped: 0, failed: [] };
  for (const rel of files) {
    const sample = await readTextSample(join(root, rel), cfg);
    if (!sample) {
      result.failed.push({ path: rel, reason: 'unreadable or non-UTF-8' });
      continue;
    }
    const rec = registry.get(rel);
    if (!rec) {
      result.added++;
      await summarizeAndPut(ctx, cfg, registry, root, rel, labels, sample);
    } else if (rec.hash !== sample.hash) {
      result.updated++;
      await summarizeAndPut(ctx, cfg, registry, root, rel, labels, sample);
    } else {
      result.skipped++;
    }
  }
  await renderAllIndexes(root, cfg, registry, labels);
  return result;
}

/**
 * Quiet-period update: follow moves, re-summarize only pending files whose
 * content changed (or that are new), then render. The caller clears pending.
 */
export async function runUpdate(ctx, cfg, registry, root, labels, pending) {
  await registry.followMoves(root, cfg);
  for (const rel of pending) {
    const sample = await readTextSample(join(root, rel), cfg);
    if (!sample) continue;
    const rec = registry.get(rel);
    if (rec && rec.hash === sample.hash) continue;
    await summarizeAndPut(ctx, cfg, registry, root, rel, labels, sample);
  }
  await renderAllIndexes(root, cfg, registry, labels);
}
