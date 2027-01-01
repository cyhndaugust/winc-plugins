'use strict';

const fs = require('fs');
const path = require('path');
const { createRequire } = require('module');

const DEFAULT_DEBOUNCE_MS = 300;
const MAX_DEBOUNCE_MS = 5000;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_ITEMS_PER_FILE = 1000;
const MAX_MESSAGE_LEN = 1024;
const MAX_TOOLTIP_LEN = 480;
const MAX_CACHE_ENTRIES = 8;
const STATUS_ID = 'eslint-live';

const CONFIG_FILES = [
  'eslint.config.js',
  'eslint.config.mjs',
  'eslint.config.cjs',
  'eslint.config.ts',
  'eslint.config.mts',
  'eslint.config.cts',
  '.eslintrc.js',
  '.eslintrc.cjs',
  '.eslintrc.json',
  '.eslintrc.yml',
  '.eslintrc.yaml',
  '.eslintrc',
];
const SIGNATURE_FILES = CONFIG_FILES.concat(['.eslintignore', 'package.json']);

// --- Position & text sync helpers ---

function posToUtf16Offset(text, pos) {
  const targetLine = Math.max(0, (pos.line || 1) - 1);
  let line = 0;
  let lineStart = 0;
  while (line < targetLine) {
    const nl = text.indexOf('\n', lineStart);
    if (nl === -1) break;
    lineStart = nl + 1;
    line++;
  }
  const nl = text.indexOf('\n', lineStart);
  const lineEnd = nl === -1 ? text.length : nl + 1;
  const targetCol = Math.max(0, (pos.column || 1) - 1);
  let chars = 0;
  let i = lineStart;
  while (i < lineEnd && chars < targetCol) {
    const code = text.codePointAt(i);
    if (code === 10 || code === 13) break;
    i += code > 0xffff ? 2 : 1;
    chars++;
  }
  return i;
}

function applyChanges(text, changes) {
  let next = text;
  for (const change of changes) {
    const start = posToUtf16Offset(next, change.start);
    const end = posToUtf16Offset(next, change.end);
    next = next.slice(0, start) + (change.text || '') + next.slice(Math.max(start, end));
  }
  return next;
}

function utf16ColToCharCol(line, utf16Col1Based) {
  const limit = Math.max(0, Math.min(line.length, (utf16Col1Based || 1) - 1));
  let chars = 0;
  let i = 0;
  while (i < limit) {
    const code = line.codePointAt(i);
    i += code > 0xffff ? 2 : 1;
    chars++;
  }
  return chars + 1;
}

function toWincDiagnostics(messages, text) {
  const rawLines = text.split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
  const items = [];
  for (const m of messages) {
    if (items.length >= MAX_ITEMS_PER_FILE) break;
    const startLine = Math.max(1, Math.min(rawLines.length || 1, m.line || 1));
    const startRaw = rawLines[startLine - 1] || '';
    const startCol = utf16ColToCharCol(startRaw, m.column || 1);

    let endLine = m.endLine ? Math.max(startLine, Math.min(rawLines.length || 1, m.endLine)) : startLine;
    let endCol;
    if (m.endLine || m.endColumn) {
      const endRaw = rawLines[endLine - 1] || '';
      endCol = utf16ColToCharCol(endRaw, m.endColumn || (m.column || 1) + 1);
      if (endLine === startLine && endCol <= startCol) endCol = startCol + 1;
    } else {
      endCol = startCol + 1;
    }

    const msg = String(m.message || 'ESLint error').slice(0, MAX_MESSAGE_LEN);
    const item = {
      start: { line: startLine, column: startCol },
      end: { line: endLine, column: endCol },
      severity: m.fatal || m.severity === 2 ? 'error' : 'warning',
      message: msg,
    };
    if (m.ruleId) item.code = String(m.ruleId);
    items.push(item);
  }
  return items;
}

// --- Settings & status formatting ---

function normalizeSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const enabled = typeof src.enabled === 'boolean' ? src.enabled : true;
  const showStatus = typeof src.showStatus === 'boolean' ? src.showStatus : true;
  let debounceMs = DEFAULT_DEBOUNCE_MS;
  if (typeof src.debounceMs === 'number' && Number.isFinite(src.debounceMs)) {
    debounceMs = Math.max(0, Math.min(MAX_DEBOUNCE_MS, Math.round(src.debounceMs)));
  }
  return { enabled, debounceMs, showStatus };
}

function formatStatus(state) {
  if (!state) return null;
  if (state.kind === 'error') {
    return {
      text: 'ESLint !',
      tooltip: String(state.error || 'ESLint failed').slice(0, MAX_TOOLTIP_LEN),
    };
  }
  if (state.kind !== 'ok') return null;
  const parts = [];
  if (state.errors > 0) parts.push(`${state.errors}E`);
  if (state.warnings > 0) parts.push(`${state.warnings}W`);
  const text = parts.length > 0 ? `ESLint ${parts.join(' ')}` : 'ESLint ✓';
  const ver = state.version ? `ESLint ${state.version}` : 'ESLint';
  const tooltip = `${ver} · ${state.durationMs} ms · ${state.cwd}`.slice(0, MAX_TOOLTIP_LEN);
  return { text, tooltip };
}

// --- ESLint resolution & LRU caching ---

function isInsideDir(targetPath, rootDir) {
  if (!rootDir) return false;
  const rel = path.relative(rootDir, targetPath);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function findUp(startDir, predicate, stopDir = null) {
  let dir = path.resolve(startDir);
  const boundary = stopDir ? path.resolve(stopDir) : null;
  const enforceBoundary = boundary && isInsideDir(dir, boundary);
  for (;;) {
    if (predicate(dir)) return dir;
    if (enforceBoundary && dir === boundary) return null;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function hasEslintConfig(dir) {
  for (const name of CONFIG_FILES) {
    if (fs.existsSync(path.join(dir, name))) return true;
  }
  const pkgPath = path.join(dir, 'package.json');
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      if (pkg && pkg.eslintConfig) return true;
    } catch (_) {}
  }
  return false;
}

function getConfigSignature(startDir) {
  const parts = [];
  let dir = path.resolve(startDir);
  for (;;) {
    for (const name of SIGNATURE_FILES) {
      const p = path.join(dir, name);
      try {
        const st = fs.statSync(p);
        parts.push(`${dir}/${name}:${st.mtimeMs}:${st.size}`);
      } catch (_) {}
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return parts.join('|');
}

function resolveEslintContext(filePath, workspaceRoot = null) {
  const startDir = path.dirname(filePath);
  if (workspaceRoot && !isInsideDir(startDir, workspaceRoot)) return null;
  const stopDir = workspaceRoot ? path.resolve(workspaceRoot) : null;
  const eslintPkgDir = findUp(
    startDir,
    (d) => fs.existsSync(path.join(d, 'node_modules', 'eslint', 'package.json')),
    stopDir
  );
  if (!eslintPkgDir) return null;
  const configDir = findUp(startDir, hasEslintConfig, stopDir);
  const cwd = configDir || eslintPkgDir;
  return { eslintPkgDir, cwd };
}

class EslintCache {
  constructor(maxEntries = MAX_CACHE_ENTRIES) {
    this.maxEntries = maxEntries;
    this.entries = new Map();
  }

  clear() {
    this.entries.clear();
  }

  async get(filePath, workspaceRoot = null) {
    const ctx = resolveEslintContext(filePath, workspaceRoot);
    if (!ctx) return null;
    const key = `${ctx.eslintPkgDir}::${ctx.cwd}`;
    // ESLint 8 cascades .eslintrc.* above workspaceRoot unless root:true is set, so watch all ancestor configs.
    const sig = getConfigSignature(ctx.cwd);
    const cached = this.entries.get(key);
    if (cached && cached.sig === sig) {
      // Refresh LRU order.
      this.entries.delete(key);
      this.entries.set(key, cached);
      return cached;
    }

    const pkgPath = path.join(ctx.eslintPkgDir, 'node_modules', 'eslint', 'package.json');
    let version = '';
    try {
      version = JSON.parse(fs.readFileSync(pkgPath, 'utf8')).version || '';
    } catch (_) {}

    const req = createRequire(path.join(ctx.eslintPkgDir, 'package.json'));
    const eslintMod = req('eslint');
    let EslintCtor = eslintMod.ESLint;
    if (typeof eslintMod.loadESLint === 'function') {
      EslintCtor = await eslintMod.loadESLint({ cwd: ctx.cwd });
    }
    if (!EslintCtor) return null;
    const instance = new EslintCtor({ cwd: ctx.cwd });
    const entry = { sig, cwd: ctx.cwd, version, eslint: instance };
    this.entries.set(key, entry);
    if (this.entries.size > this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      this.entries.delete(oldestKey);
    }
    return entry;
  }
}

// --- JSON-RPC framing ---

function encodeMessage(obj) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  return Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, 'ascii'), body]);
}

function createMessageParser(onMessage) {
  let buf = Buffer.alloc(0);
  const SEP = Buffer.from('\r\n\r\n', 'ascii');
  return (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    for (;;) {
      const sepIdx = buf.indexOf(SEP);
      if (sepIdx === -1) return;
      const header = buf.slice(0, sepIdx).toString('ascii');
      const m = /content-length:\s*(\d+)/i.exec(header);
      if (!m) {
        buf = buf.slice(sepIdx + 4);
        continue;
      }
      const len = Number(m[1]);
      const bodyStart = sepIdx + 4;
      if (buf.length < bodyStart + len) return;
      const body = buf.slice(bodyStart, bodyStart + len).toString('utf8');
      buf = buf.slice(bodyStart + len);
      try {
        onMessage(JSON.parse(body));
      } catch (_) {}
    }
  };
}

// --- Main server ---

function extractWorkspaceRoot(params) {
  const ws = params && params.workspace && typeof params.workspace === 'object' ? params.workspace : params;
  if (!ws || ws.remote || typeof ws.path !== 'string' || !ws.path) return null;
  return path.resolve(ws.path);
}

function startServer(stdin = process.stdin, stdout = process.stdout) {
  const docs = new Map(); // documentId -> { path, revision, text, timer, queued, desynced, status }
  const cache = new EslintCache();
  let settings = normalizeSettings(null);
  let activeDocId = null;
  let lastStatusKey = null;
  let workspaceRoot = null;
  let workspaceEpoch = 0;
  let queue = Promise.resolve();

  function send(method, params) {
    stdout.write(encodeMessage({ jsonrpc: '2.0', method, params }));
  }

  function updateStatusBar() {
    if (!settings.enabled || !settings.showStatus) {
      if (lastStatusKey !== null) {
        lastStatusKey = null;
        send('winc/setStatus', { id: STATUS_ID, text: null });
      }
      return;
    }
    const doc = activeDocId !== null ? docs.get(activeDocId) : null;
    const formatted = doc ? formatStatus(doc.status) : null;
    const nextKey = formatted ? `${formatted.text}|${formatted.tooltip}` : null;
    if (nextKey === lastStatusKey) return;
    lastStatusKey = nextKey;
    if (!formatted) {
      send('winc/setStatus', { id: STATUS_ID, text: null });
    } else {
      send('winc/setStatus', { id: STATUS_ID, text: formatted.text, tooltip: formatted.tooltip });
    }
  }

  function publish(filePath, revision, items) {
    const file = { path: filePath, items };
    if (revision !== undefined) file.revision = revision;
    send('winc/setDiagnostics', { files: [file] });
  }

  function clearAllTimers() {
    for (const doc of docs.values()) {
      if (doc.timer) {
        clearTimeout(doc.timer);
        doc.timer = null;
      }
    }
  }

  async function lintDocument(docId, targetDoc, expectedEpoch) {
    if (expectedEpoch !== workspaceEpoch) return;
    if (docs.get(docId) !== targetDoc) return;
    targetDoc.queued = false;
    if (!settings.enabled || targetDoc.desynced || !targetDoc.path) return;
    const { path: filePath, revision, text } = targetDoc;
    const isStillCurrent = () =>
      settings.enabled &&
      expectedEpoch === workspaceEpoch &&
      docs.get(docId) === targetDoc &&
      targetDoc.revision === revision &&
      !targetDoc.desynced;

    if (Buffer.byteLength(text, 'utf8') > MAX_FILE_BYTES) {
      targetDoc.status = null;
      publish(filePath, revision, []);
      if (docId === activeDocId) updateStatusBar();
      return;
    }

    const startedAt = Date.now();
    try {
      const entry = await cache.get(filePath, workspaceRoot);
      if (!isStillCurrent()) return;
      if (!entry) {
        targetDoc.status = null;
        publish(filePath, revision, []);
        if (docId === activeDocId) updateStatusBar();
        return;
      }
      const { eslint, cwd, version } = entry;
      // Parsers like @babel/eslint-parser resolve babel.config.js from process.cwd().
      const prevCwd = process.cwd();
      let changedCwd = false;
      try {
        if (prevCwd !== cwd) {
          try {
            process.chdir(cwd);
            changedCwd = true;
          } catch (_) {}
        }
        if (typeof eslint.isPathIgnored === 'function' && (await eslint.isPathIgnored(filePath))) {
          if (isStillCurrent()) {
            targetDoc.status = null;
            publish(filePath, revision, []);
            if (docId === activeDocId) updateStatusBar();
          }
          return;
        }
        const results = await eslint.lintText(text, { filePath });
        if (!isStillCurrent()) return;
        const messages = results && results[0] && Array.isArray(results[0].messages) ? results[0].messages : [];
        const items = toWincDiagnostics(messages, text);
        let errors = 0;
        let warnings = 0;
        for (const item of items) {
          if (item.severity === 'error') errors++;
          else warnings++;
        }
        targetDoc.status = {
          kind: 'ok',
          errors,
          warnings,
          version,
          cwd,
          durationMs: Math.max(0, Date.now() - startedAt),
        };
        publish(filePath, revision, items);
        if (docId === activeDocId) updateStatusBar();
      } finally {
        if (changedCwd) {
          try {
            process.chdir(prevCwd);
          } catch (_) {}
        }
      }
    } catch (err) {
      const message = err && err.message ? err.message : String(err);
      if (isStillCurrent()) {
        targetDoc.status = { kind: 'error', error: message };
        publish(filePath, revision, []);
        if (docId === activeDocId) updateStatusBar();
      }
      process.stderr.write(`[eslint-live] ${filePath}: ${message}\n`);
    }
  }

  function scheduleLint(docId, delayMs) {
    if (!settings.enabled) return;
    const doc = docs.get(docId);
    if (!doc) return;
    if (doc.timer) {
      clearTimeout(doc.timer);
      doc.timer = null;
    }
    const run = () => {
      if (docs.get(docId) !== doc) return;
      doc.timer = null;
      if (doc.queued) return;
      doc.queued = true;
      const epoch = workspaceEpoch;
      // shortcut: serial queue avoids overlapping lints; fine for single-editor typing, upgrade to per-project workers if multi-file batch lint is added.
      queue = queue.then(() => lintDocument(docId, doc, epoch));
    };
    if (delayMs > 0) {
      doc.timer = setTimeout(run, delayMs);
    } else {
      run();
    }
  }

  function applySettings(nextRaw) {
    const prevEnabled = settings.enabled;
    settings = normalizeSettings(nextRaw);
    if (!settings.enabled) {
      clearAllTimers();
      for (const doc of docs.values()) {
        doc.status = null;
        doc.queued = false;
      }
      send('winc/setDiagnostics', { files: [], replace: true });
      updateStatusBar();
      return;
    }
    updateStatusBar();
    if (!prevEnabled) {
      for (const docId of docs.keys()) scheduleLint(docId, 0);
    }
  }

  function handleMessage(msg) {
    if (!msg || typeof msg.method !== 'string') return;
    const { method, params = {} } = msg;

    if (method === 'winc/exit') {
      clearAllTimers();
      docs.clear();
      process.exit(0);
      return;
    }

    if (method === 'winc/initialize') {
      const root = extractWorkspaceRoot(params);
      if (root) workspaceRoot = root;
      if (params.settings) applySettings(params.settings);
      return;
    }

    if (method === 'winc/settingsChanged') {
      applySettings(params.settings !== undefined ? params.settings : params);
      return;
    }

    if (method === 'winc/workspaceChanged') {
      workspaceEpoch++;
      workspaceRoot = extractWorkspaceRoot(params);
      clearAllTimers();
      docs.clear();
      activeDocId = null;
      cache.clear();
      send('winc/setDiagnostics', { files: [], replace: true });
      updateStatusBar();
      return;
    }

    if (method === 'winc/activeEditorChanged') {
      activeDocId = params.document !== undefined ? params.document : null;
      updateStatusBar();
      return;
    }

    if (method === 'winc/documentOpened') {
      if (params.remote || !params.path || typeof params.text !== 'string') return;
      const prev = docs.get(params.document);
      if (prev && prev.timer) clearTimeout(prev.timer);
      docs.set(params.document, {
        path: params.path,
        revision: params.revision,
        text: params.text,
        timer: null,
        queued: false,
        desynced: false,
        status: null,
      });
      if (activeDocId === null) activeDocId = params.document;
      scheduleLint(params.document, 0);
      return;
    }

    if (method === 'winc/documentChanged') {
      const doc = docs.get(params.document);
      if (!doc) return;
      if (typeof params.text === 'string') {
        doc.text = params.text;
        doc.revision = params.revision;
        doc.desynced = false;
      } else if (Array.isArray(params.changes)) {
        if (doc.desynced || (params.baseRevision !== undefined && params.baseRevision !== doc.revision)) {
          if (!doc.desynced) {
            doc.desynced = true;
            if (doc.timer) {
              clearTimeout(doc.timer);
              doc.timer = null;
            }
            doc.status = null;
            if (doc.path) publish(doc.path, undefined, []);
            if (params.document === activeDocId) updateStatusBar();
          }
          return;
        }
        doc.text = applyChanges(doc.text, params.changes);
        doc.revision = params.revision;
      }
      scheduleLint(params.document, settings.debounceMs);
      return;
    }

    if (method === 'winc/documentSaved') {
      const doc = docs.get(params.document);
      if (!doc) return;
      if (params.revision !== undefined) doc.revision = params.revision;
      if (typeof params.text === 'string') {
        doc.text = params.text;
        doc.desynced = false;
      } else if (doc.desynced && doc.path) {
        try {
          const st = fs.statSync(doc.path);
          if (st.size <= MAX_FILE_BYTES) {
            doc.text = fs.readFileSync(doc.path, 'utf8');
            doc.desynced = false;
          }
        } catch (_) {}
      }
      scheduleLint(params.document, 0);
      return;
    }

    if (method === 'winc/documentClosed') {
      const doc = docs.get(params.document);
      if (!doc) return;
      if (doc.timer) clearTimeout(doc.timer);
      docs.delete(params.document);
      if (doc.path) send('winc/setDiagnostics', { files: [{ path: doc.path, items: [] }] });
      if (activeDocId === params.document) {
        activeDocId = null;
        updateStatusBar();
      }
    }
  }

  stdin.on('data', createMessageParser(handleMessage));
  stdin.on('end', () => {
    clearAllTimers();
    process.exit(0);
  });
  stdin.resume();
}

if (require.main === module) {
  startServer();
}

module.exports = {
  applyChanges,
  toWincDiagnostics,
  normalizeSettings,
  formatStatus,
  resolveEslintContext,
  EslintCache,
  encodeMessage,
  createMessageParser,
  startServer,
};
