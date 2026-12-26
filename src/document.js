const LABELS = {
  zh: {
    title: '文件说明',
    maintainer: '由 dsh-file-digest 自动维护',
    updated: '最后更新',
    fileCol: '文件名',
    funcCol: '功能',
    notesHead: '## 手写备注',
    notesHint: '（以下内容由用户手写，插件永不修改）',
    failedPrefix: '（总结失败：',
    failedSuffix: '）',
    unknownTag: '（位置不明）',
    recoveredNotice: '（索引曾被移动，备注自旧副本恢复）',
  },
  en: {
    title: 'File digest',
    maintainer: 'Maintained automatically by dsh-file-digest',
    updated: 'LAST UPDATED',
    fileCol: 'File',
    funcCol: 'Function',
    notesHead: '## Notes',
    notesHint: '(User-written notes below; never modified by the plugin)',
    failedPrefix: '(summary failed: ',
    failedSuffix: ')',
    unknownTag: '(location unknown)',
    recoveredNotice: '(Index was moved; notes recovered from an old copy)',
  },
};

/** Label set for a language; unknown languages fall back to English. */
export function labelsFor(language) {
  return LABELS[language] ?? LABELS.en;
}

/**
 * Split an existing document into its user-notes part. Notes run from the
 * first line that is exactly the notes heading to the end of the file.
 * A document without the heading is treated entirely as notes; blank
 * documents yield null.
 */
export function parseDoc(text, labels) {
  if (text == null || text.trim() === '') return { notes: null };
  const lines = text.split('\n');
  const idx = lines.findIndex((line) => line.trimEnd() === labels.notesHead);
  if (idx >= 0) return { notes: lines.slice(idx).join('\n') };
  return { notes: text };
}

function escapeCell(value) {
  return String(value).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function timestamp(now) {
  const p = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())} ${p(now.getHours())}:${p(now.getMinutes())}`;
}

/** Render the plugin-owned auto section: heading, maintainer line, table. */
export function renderAuto(entries, labels, now, notice = false) {
  const sorted = [...entries].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const rows = sorted.map((e) => `| ${escapeCell(e.name)} | ${escapeCell(e.summary)} |`);
  const head = [
    `# ${labels.title}`,
    '',
    `> ${labels.maintainer} · ${labels.updated}: ${timestamp(now)}`,
  ];
  if (notice) head.push(`> ${labels.recoveredNotice}`);
  return [
    ...head,
    '',
    `| ${labels.fileCol} | ${labels.funcCol} |`,
    '| --- | --- |',
    ...rows,
  ].join('\n');
}

/**
 * Combine a fresh auto section with the preserved notes of an existing
 * document. Markerless existing content is adopted wholesale as notes.
 */
export function mergeDoc(existing, entries, labels, now, notice = false) {
  const auto = renderAuto(entries, labels, now, notice);
  const { notes } = parseDoc(existing, labels);
  if (notes == null) {
    return `${auto}\n\n${labels.notesHead}\n\n${labels.notesHint}\n`;
  }
  if (notes.startsWith(labels.notesHead)) {
    return `${auto}\n\n${notes}`;
  }
  return `${auto}\n\n${labels.notesHead}\n\n${existing}`;
}

/**
 * Display names for relative paths: unique basenames stay bare; colliding
 * basenames gain their nearest parent directory in parentheses ('.' at root).
 */
export function disambiguate(relPaths) {
  const counts = new Map();
  for (const p of relPaths) {
    const base = p.split('/').pop();
    counts.set(base, (counts.get(base) ?? 0) + 1);
  }
  const out = new Map();
  for (const p of relPaths) {
    const parts = p.split('/');
    const base = parts.pop();
    if (counts.get(base) > 1) {
      const parent = parts.pop() ?? '.';
      out.set(p, `${base} (${parent})`);
    } else {
      out.set(p, base);
    }
  }
  return out;
}
