import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

/**
 * Every file under root as sorted relative '/' paths, skipping hidden
 * directories and cfg.excludeDirs. No text filtering (callers apply their own).
 * A root-level readdir failure propagates (callers must abort before mutating
 * state); unreadable subdirectories are recorded in report.unreadable and
 * their subtrees skipped.
 */
export async function walkAllFiles(root, cfg, report) {
  const out = [];
  async function walk(dir, relDir) {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch (e) {
      if (relDir === '') throw e;
      report?.unreadable.push(relDir);
      return;
    }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const abs = join(dir, e.name);
      const rel = relDir ? relDir + '/' + e.name : e.name;
      if (e.isDirectory()) {
        if (cfg.excludeDirs.includes(e.name)) continue;
        await walk(abs, rel);
      } else if (e.isFile()) {
        out.push(rel);
      }
    }
  }
  await walk(root, '');
  return out.sort();
}

function segMatch(pat, segs, i, j) {
  if (i === pat.length) return j === segs.length;
  if (pat[i] === '**') {
    for (let k = j; k <= segs.length; k++) {
      if (segMatch(pat, segs, i + 1, k)) return true;
    }
    return false;
  }
  if (j >= segs.length) return false;
  if (pat[i] === '*' || pat[i] === segs[j]) return segMatch(pat, segs, i + 1, j + 1);
  return false;
}

/** Glob match on '/'-separated directory paths: '*' = one segment, '**' = zero or more. */
export function matchPattern(relDir, pattern) {
  return segMatch(pattern.split('/'), relDir.split('/').filter(Boolean), 0, 0);
}

/**
 * The directory whose index owns a file: the deepest ancestor directory of
 * the file matching any folderIndexDirs pattern; '' (workspace root) when none.
 */
export function indexDirFor(relPath, cfg) {
  const idx = relPath.lastIndexOf('/');
  if (idx < 0) return '';
  const dir = relPath.slice(0, idx);
  const parts = dir.split('/');
  let best = '';
  let bestDepth = 0;
  for (let n = parts.length; n >= 1; n--) {
    const prefix = parts.slice(0, n).join('/');
    if (cfg.folderIndexDirs.some((p) => matchPattern(prefix, p))) {
      if (n > bestDepth) {
        best = prefix;
        bestDepth = n;
      }
      break;
    }
  }
  return best;
}

/**
 * Open the persistent tracking registry for one workspace root over the
 * json storage backend's kv facet. Keys are relative '/' paths; records
 * {hash, summary, unknown?} double as the summary cache.
 */
export async function openRegistry(ctx, root) {
  const name = 'file-digest-' + createHash('sha1').update(root).digest('hex').slice(0, 12);
  const unit = await ctx.storage.backend.get('json').kv.open({
    name,
    version: 1,
    tables: ['files'],
    hasGlobal: false,
  });
  const data = await unit.loadAll();
  const map = new Map(Object.entries(data.tables?.files ?? {}));

  return {
    get(rel) {
      return map.get(rel);
    },
    async put(rel, rec) {
      map.set(rel, rec);
      await unit.putRecord('files', rel, rec);
    },
    async delete(rel) {
      map.delete(rel);
      await unit.deleteRecord('files', rel);
    },
    entries() {
      return map.entries();
    },
    async followMoves(root, cfg) {
      const report = { unreadable: [] };
      const all = await walkAllFiles(root, cfg, report);
      const present = new Set(all);
      const byBase = new Map();
      for (const rel of all) {
        const base = rel.split('/').pop();
        if (!byBase.has(base)) byBase.set(base, []);
        byBase.get(base).push(rel);
      }
      const underUnreadable = (rel) =>
        report.unreadable.some((d) => rel === d || rel.startsWith(d + '/'));
      const moved = [];
      const removed = [];
      const ambiguous = [];
      for (const [rel, rec] of [...map.entries()]) {
        if (present.has(rel)) {
          if (rec.unknown) {
            const { unknown, ...rest } = rec;
            await this.put(rel, rest);
          }
          continue;
        }
        if (underUnreadable(rel)) continue;
        const base = rel.split('/').pop();
        const candidates = byBase.get(base) ?? [];
        if (candidates.length === 1) {
          const to = candidates[0];
          const { unknown, ...rest } = rec;
          await this.put(to, rest);
          await this.delete(rel);
          moved.push({ from: rel, to });
        } else if (candidates.length === 0) {
          await this.delete(rel);
          removed.push(rel);
        } else {
          await this.put(rel, { ...rec, unknown: true });
          ambiguous.push(rel);
        }
      }
      return { moved, removed, ambiguous };
    },
    async close() {
      await unit.close();
    },
  };
}
