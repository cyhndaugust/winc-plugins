'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');

const PLUGIN_DIR = path.join(__dirname, '..', 'plugins', 'eslint-live');
const {
  applyChanges,
  toWincDiagnostics,
  normalizeSettings,
  formatStatus,
  resolveEslintContext,
  encodeMessage,
  createMessageParser,
} = require(path.join(PLUGIN_DIR, 'server.cjs'));

function createMockProject(eslintSource) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'winc-eslint-live-'));
  const eslintDir = path.join(tmpDir, 'node_modules', 'eslint');
  fs.mkdirSync(eslintDir, { recursive: true });
  fs.writeFileSync(
    path.join(eslintDir, 'package.json'),
    JSON.stringify({ name: 'eslint', version: '8.57.0', main: 'index.js' })
  );
  fs.writeFileSync(path.join(eslintDir, 'index.js'), eslintSource);
  fs.writeFileSync(path.join(tmpDir, '.eslintrc.json'), '{}');
  return tmpDir;
}

function spawnServer() {
  const child = cp.spawn(process.execPath, [path.join(PLUGIN_DIR, 'server.cjs')], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const received = [];
  const listeners = [];
  child.stdout.on(
    'data',
    createMessageParser((msg) => {
      received.push(msg);
      for (const fn of listeners.splice(0)) fn();
    })
  );
  const waitFor = (predicate, timeoutMs = 4000) =>
    new Promise((resolve, reject) => {
      const check = () => {
        const hit = received.find(predicate);
        if (hit) {
          clearTimeout(timer);
          resolve(hit);
          return true;
        }
        return false;
      };
      const timer = setTimeout(
        () => reject(new Error(`Timed out waiting for message. Got: ${JSON.stringify(received)}`)),
        timeoutMs
      );
      if (check()) return;
      const onMsg = () => {
        if (!check()) listeners.push(onMsg);
      };
      listeners.push(onMsg);
    });
  const send = (method, params) => child.stdin.write(encodeMessage({ jsonrpc: '2.0', method, params }));
  const close = async () => {
    send('winc/exit', {});
    await new Promise((resolve) => child.on('exit', resolve));
  };
  return { child, received, waitFor, send, close };
}

test('locale files have matching keys and cover plugin.json placeholders', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'plugin.json'), 'utf8'));
  const en = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'locales', 'en-US.json'), 'utf8'));
  const zh = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'locales', 'zh-CN.json'), 'utf8'));

  assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort());
  for (const key of Object.keys(en)) {
    assert.ok(en[key].trim().length > 0);
    assert.ok(zh[key].trim().length > 0);
  }
  const refs = JSON.stringify(manifest).match(/%([^%]+)%/g) || [];
  for (const ref of refs) {
    const key = ref.slice(1, -1);
    assert.ok(Object.prototype.hasOwnProperty.call(en, key), `Missing locale key: ${key}`);
  }
});

test('normalizeSettings clamps bounds and preserves defaults', () => {
  assert.deepEqual(normalizeSettings(null), { enabled: true, debounceMs: 300, showStatus: true });
  assert.deepEqual(normalizeSettings({ enabled: false, debounceMs: -50, showStatus: false }), {
    enabled: false,
    debounceMs: 0,
    showStatus: false,
  });
  assert.deepEqual(normalizeSettings({ debounceMs: 99999 }), {
    enabled: true,
    debounceMs: 5000,
    showStatus: true,
  });
});

test('formatStatus formats clean, problems and error states', () => {
  assert.equal(formatStatus(null), null);
  assert.equal(formatStatus({ kind: 'ok', errors: 0, warnings: 0, version: '8.57.0', durationMs: 12, cwd: '/p' }).text, 'ESLint ✓');
  assert.equal(formatStatus({ kind: 'ok', errors: 2, warnings: 1, version: '8.57.0', durationMs: 12, cwd: '/p' }).text, 'ESLint 2E 1W');
  const err = formatStatus({ kind: 'error', error: 'Invalid config' });
  assert.equal(err.text, 'ESLint !');
  assert.match(err.tooltip, /Invalid config/);
});

test('applyChanges handles multi-line edits, CRLF and emoji character columns', () => {
  const initial = 'const a = "🚀1";\r\nconst b = 2;\r\n';
  const updated = applyChanges(initial, [
    { start: { line: 1, column: 13 }, end: { line: 1, column: 14 }, text: '99' },
    { start: { line: 2, column: 11 }, end: { line: 2, column: 12 }, text: '3\r\nconst c = 4' },
  ]);
  assert.equal(updated, 'const a = "🚀99";\r\nconst b = 3\r\nconst c = 4;\r\n');
});

test('toWincDiagnostics maps severities, codes, missing end ranges and emoji columns', () => {
  const text = 'const s = "🚀"; var x = 1\n';
  const items = toWincDiagnostics(
    [
      {
        line: 1,
        column: 17,
        endLine: 1,
        endColumn: 20,
        severity: 2,
        message: 'Unexpected var',
        ruleId: 'no-var',
      },
      {
        line: 1,
        column: 1,
        severity: 1,
        message: 'Missing semicolon',
      },
    ],
    text
  );

  assert.deepEqual(items, [
    {
      start: { line: 1, column: 16 },
      end: { line: 1, column: 19 },
      severity: 'error',
      message: 'Unexpected var',
      code: 'no-var',
    },
    {
      start: { line: 1, column: 1 },
      end: { line: 1, column: 2 },
      severity: 'warning',
      message: 'Missing semicolon',
    },
  ]);
});

test('resolveEslintContext returns null when project has no local eslint', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'winc-eslint-none-'));
  try {
    const file = path.join(tmpDir, 'index.js');
    fs.writeFileSync(file, 'const x = 1;\n');
    assert.equal(resolveEslintContext(file), null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('server reports diagnostics, updates status bar, handles settingsChanged and clears on close', async () => {
  const tmpDir = createMockProject(`
    class ESLint {
      async isPathIgnored() { return false; }
      async lintText(code) {
        const idx = code.indexOf('var ');
        if (idx === -1) return [{ messages: [] }];
        return [{
          messages: [{
            line: 1,
            column: idx + 1,
            endLine: 1,
            endColumn: idx + 4,
            severity: 2,
            message: 'Unexpected var',
            ruleId: 'no-var'
          }]
        }];
      }
    }
    module.exports = { ESLint };
  `);
  const filePath = path.join(tmpDir, 'demo.js');
  fs.writeFileSync(filePath, 'var a = 1;\n');

  const srv = spawnServer();
  try {
    srv.send('winc/initialize', { settings: { enabled: true, debounceMs: 50, showStatus: true } });
    srv.send('winc/documentOpened', {
      document: 1,
      revision: 1,
      path: filePath,
      language: 'javascript',
      text: 'var a = 1;\n',
    });

    const diag1 = await srv.waitFor((m) => m.method === 'winc/setDiagnostics' && m.params.files[0]?.revision === 1);
    assert.equal(diag1.params.files[0].items.length, 1);
    assert.equal(diag1.params.files[0].items[0].code, 'no-var');

    const status1 = await srv.waitFor((m) => m.method === 'winc/setStatus' && m.params.text === 'ESLint 1E');
    assert.match(status1.params.tooltip, /ESLint 8\.57\.0/);

    // Disable via settingsChanged clears diagnostics and hides status
    srv.send('winc/settingsChanged', { settings: { enabled: false, showStatus: true } });
    await srv.waitFor((m) => m.method === 'winc/setDiagnostics' && m.params.replace === true);
    await srv.waitFor((m) => m.method === 'winc/setStatus' && m.params.text === null);

    // Re-enable and fix the issue via incremental change + save
    srv.send('winc/settingsChanged', { settings: { enabled: true, debounceMs: 50, showStatus: true } });
    srv.send('winc/documentChanged', {
      document: 1,
      baseRevision: 1,
      revision: 2,
      changes: [{ start: { line: 1, column: 1 }, end: { line: 1, column: 4 }, text: 'const' }],
    });
    srv.send('winc/documentSaved', { document: 1, revision: 2, path: filePath, language: 'javascript' });

    const diag2 = await srv.waitFor((m) => m.method === 'winc/setDiagnostics' && m.params.files[0]?.revision === 2);
    assert.deepEqual(diag2.params.files[0].items, []);
    await srv.waitFor((m) => m.method === 'winc/setStatus' && m.params.text === 'ESLint ✓');

    // Close document clears diagnostics and status
    srv.send('winc/documentClosed', { document: 1 });
    await srv.waitFor(
      (m) =>
        m.method === 'winc/setDiagnostics' &&
        m.params.files[0]?.path === filePath &&
        m.params.files[0]?.revision === undefined &&
        m.params.files[0]?.items.length === 0
    );

    await srv.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('server survives ESLint runtime error and surfaces error status without crashing', async () => {
  const tmpDir = createMockProject(`
    class ESLint {
      async isPathIgnored() { return false; }
      async lintText() { throw new Error('Broken eslintrc config'); }
    }
    module.exports = { ESLint };
  `);
  const filePath = path.join(tmpDir, 'broken.js');
  fs.writeFileSync(filePath, 'const a = 1;\n');

  const srv = spawnServer();
  try {
    srv.send('winc/documentOpened', {
      document: 1,
      revision: 1,
      path: filePath,
      language: 'javascript',
      text: 'const a = 1;\n',
    });

    const errStatus = await srv.waitFor((m) => m.method === 'winc/setStatus' && m.params.text === 'ESLint !');
    assert.match(errStatus.params.tooltip, /Broken eslintrc config/);

    // Switching to non-text tab clears status
    srv.send('winc/activeEditorChanged', { document: null });
    await srv.waitFor((m) => m.method === 'winc/setStatus' && m.params.text === null);

    await srv.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
