'use strict';

const fs = require('fs');
const path = require('path');
const { createRequire } = require('module');

const DEBOUNCE_MS = 300;
const MAX_ITEMS_PER_FILE = 1000;
const MAX_MESSAGE_LEN = 1024;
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

// --- Position & text sync helpers ---

function splitLinesPreserveEol(text) {
  const lines = [];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\n') {
      lines.push(text.slice(start, i + 1));
      start = i + 1;
    }
  }
  lines.push(text.slice(start));
  return lines;
}

function lineOffsetForCharCol(line, col1Based) {
  const target = Math.max(0, col1Based - 1);
  let chars = 0;
  let i = 0;
  while (i < line.length && chars < target) {
    const code = line.codePointAt(i);
    if (code === 10 || code === 13) break;
    i += code > 0xffff ? 2 : 1;
    chars++;
  }
  return i;
}

function posToUtf16Offset(text, pos) {
  const lines = splitLinesPreserveEol(text);
  const lineIdx = Math.max(0, Math.min(lines.length - 1, (pos.line || 1) - 1));
  let offset = 0;
  for (let i = 0; i < lineIdx; i++) offset += lines[i].length;
  offset += lineOffsetForCharCol(lines[lineIdx], pos.column || 1);
  return offset;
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

// --- ESLint resolution & caching ---

function findUp(startDir, predicate) {
  let dir = path.resolve(startDir);
  for (;;) {
    if (predicate(dir)) return dir;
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

function getConfigSignature(dir) {
  const parts = [];
  for (const name of CONFIG_FILES.concat(['package.json'])) {
    const p = path.join(dir, name);
    try {
      const st = fs.statSync(p);
      parts.push(`${name}:${st.mtimeMs}`);
    } catch (_) {}
  }
  return parts.join('|');
}

function resolveEslintContext(filePath) {
  const startDir = path.dirname(filePath);
  const eslintPkgDir = findUp(startDir, (d) =>
    fs.existsSync(path.join(d, 'node_modules', 'eslint', 'package.json'))
  );
  if (!eslintPkgDir) return null;
  const configDir = findUp(startDir, hasEslintConfig);
  const cwd = configDir || eslintPkgDir;
  return { eslintPkgDir, cwd };
}

class EslintCache {
  constructor() {
    this.entries = new Map();
  }

  clear() {
    this.entries.clear();
  }

  async get(filePath) {
    const ctx = resolveEslintContext(filePath);
    if (!ctx) return null;
    const key = `${ctx.eslintPkgDir}::${ctx.cwd}`;
    const sig = getConfigSignature(ctx.cwd);
    const cached = this.entries.get(key);
    if (cached && cached.sig === sig) return cached;

    const req = createRequire(path.join(ctx.eslintPkgDir, 'package.json'));
    const eslintMod = req('eslint');
    let EslintCtor = eslintMod.ESLint;
    if (typeof eslintMod.loadESLint === 'function') {
      EslintCtor = await eslintMod.loadESLint({ cwd: ctx.cwd });
    }
    if (!EslintCtor) return null;
    const instance = new EslintCtor({ cwd: ctx.cwd });
    const entry = { sig, cwd: ctx.cwd, eslint: instance };
    this.entries.set(key, entry);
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

function startServer(stdin = process.stdin, stdout = process.stdout) {
  const docs = new Map(); // documentId -> { path, revision, text, timer, desynced }
  const cache = new EslintCache();
  let queue = Promise.resolve();

  function send(method, params) {
    stdout.write(encodeMessage({ jsonrpc: '2.0', method, params }));
  }

  function publish(filePath, revision, items) {
    const file = { path: filePath, items };
    if (revision !== undefined) file.revision = revision;
    send('winc/setDiagnostics', { files: [file] });
  }

  async function lintDocument(docId) {
    const doc = docs.get(docId);
    if (!doc || doc.desynced || !doc.path) return;
    const { path: filePath, revision, text } = doc;
    try {
      const entry = await cache.get(filePath);
      if (!entry) return;
      const { eslint, cwd } = entry;
      // Parsers like @babel/eslint-parser resolve babel.config.js from process.cwd().
      if (process.cwd() !== cwd) process.chdir(cwd);
      if (typeof eslint.isPathIgnored === 'function' && (await eslint.isPathIgnored(filePath))) {
        const latest = docs.get(docId);
        if (latest && latest.revision === revision) publish(filePath, revision, []);
        return;
      }
      const results = await eslint.lintText(text, { filePath });
      const latest = docs.get(docId);
      if (!latest || latest.revision !== revision) return;
      const messages = results && results[0] && Array.isArray(results[0].messages) ? results[0].messages : [];
      publish(filePath, revision, toWincDiagnostics(messages, text));
    } catch (err) {
      // ESLint config/runtime error: log to stderr without crashing the resident server.
      process.stderr.write(`[eslint-live] ${filePath}: ${err && err.message ? err.message : String(err)}\n`);
    }
  }

  function scheduleLint(docId, delayMs) {
    const doc = docs.get(docId);
    if (!doc) return;
    if (doc.timer) {
      clearTimeout(doc.timer);
      doc.timer = null;
    }
    const run = () => {
      const current = docs.get(docId);
      if (current) current.timer = null;
      // shortcut: serial queue avoids overlapping lints; fine for single-editor typing, upgrade to per-project workers if multi-file batch lint is added.
      queue = queue.then(() => lintDocument(docId));
    };
    if (delayMs > 0) {
      doc.timer = setTimeout(run, delayMs);
    } else {
      run();
    }
  }

  function handleMessage(msg) {
    if (!msg || typeof msg.method !== 'string') return;
    const { method, params = {} } = msg;

    if (method === 'winc/exit') {
      for (const doc of docs.values()) {
        if (doc.timer) clearTimeout(doc.timer);
      }
      docs.clear();
      process.exit(0);
      return;
    }

    if (method === 'winc/workspaceChanged') {
      cache.clear();
      send('winc/setDiagnostics', { files: [], replace: true });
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
        desynced: false,
      });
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
        if (params.baseRevision !== undefined && params.baseRevision !== doc.revision) {
          doc.desynced = true;
          return;
        }
        doc.text = applyChanges(doc.text, params.changes);
        doc.revision = params.revision;
      }
      scheduleLint(params.document, DEBOUNCE_MS);
      return;
    }

    if (method === 'winc/documentSaved') {
      const doc = docs.get(params.document);
      if (!doc) return;
      if (params.revision !== undefined) doc.revision = params.revision;
      scheduleLint(params.document, 0);
      return;
    }

    if (method === 'winc/documentClosed') {
      const doc = docs.get(params.document);
      if (!doc) return;
      if (doc.timer) clearTimeout(doc.timer);
      docs.delete(params.document);
      if (doc.path) send('winc/setDiagnostics', { files: [{ path: doc.path, items: [] }] });
    }
  }

  stdin.on('data', createMessageParser(handleMessage));
  stdin.resume();
}

if (require.main === module) {
  startServer();
}

module.exports = {
  applyChanges,
  toWincDiagnostics,
  resolveEslintContext,
  EslintCache,
  encodeMessage,
  createMessageParser,
  startServer,
};
