const DEFAULT_EXTENSIONS = [
  'md', 'txt', 'py', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'json',
  'yaml', 'yml', 'csv', 'html', 'css', 'ps1', 'bat', 'cmd', 'sql', 'log',
  'rst', 'tex', 'toml', 'xml', 'ini', 'cfg', 'gitignore', 'sh', 'rs', 'go',
  'java', 'c', 'cpp', 'h',
];
const DEFAULT_EXCLUDE_DIRS = [
  'node_modules', '.git', '.pnpm', 'dist', 'out', '__pycache__', '.tmp', '.stage',
];

function positiveNumber(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function arrayOr(value, fallback) {
  return Array.isArray(value) ? value : fallback;
}

/** Normalize a raw plugin row config; provided arrays replace defaults wholesale. */
export function normalizeConfig(raw = {}) {
  const r = raw ?? {};
  const docName = typeof r.docName === 'string' && r.docName.trim() ? r.docName : '文件说明.md';
  return {
    idleMs: positiveNumber(r.idleMs, 300000),
    models: arrayOr(r.models, []),
    language: typeof r.language === 'string' && r.language ? r.language : 'en',
    docName,
    textExtensions: arrayOr(r.textExtensions, [...DEFAULT_EXTENSIONS]),
    maxFileBytes: positiveNumber(r.maxFileBytes, 524288),
    headBytes: positiveNumber(r.headBytes, 32768),
    excludeDirs: arrayOr(r.excludeDirs, [...DEFAULT_EXCLUDE_DIRS]),
    excludeFiles: arrayOr(r.excludeFiles, [docName]),
    folderIndexDirs: arrayOr(r.folderIndexDirs, []),
    extraTriggerTools: arrayOr(r.extraTriggerTools, []),
  };
}
