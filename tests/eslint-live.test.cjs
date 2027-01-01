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
  resolveEslintContext,
  encodeMessage,
  createMessageParser,
} = require(path.join(PLUGIN_DIR, 'server.cjs'));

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

test('applyChanges handles multi-line edits, CRLF and emoji character columns', () => {
  const initial = 'const a = "🚀1";\r\nconst b = 2;\r\n';
  const updated = applyChanges(initial, [
    // Replace "1" after emoji (🚀 is 1 char, so column 13 is "1")
    { start: { line: 1, column: 13 }, end: { line: 1, column: 14 }, text: '99' },
    // Replace "2" on line 2
    { start: { line: 2, column: 11 }, end: { line: 2, column: 12 }, text: '3\r\nconst c = 4' },
  ]);
  assert.equal(updated, 'const a = "🚀99";\r\nconst b = 3\r\nconst c = 4;\r\n');
});

test('toWincDiagnostics maps severities, codes, missing end ranges and emoji columns', () => {
  const text = 'const s = "🚀"; var x = 1\n';
  // UTF-16 index of "var" is 16 ("const s = \"" (11) + "🚀" (2 UTF-16 units) + "\"; " (3) = 16 -> 1-based col 17)
  // In Unicode chars, 🚀 is 1 char -> 1-based char col 16.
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

test('server reports live diagnostics on documentOpened and clears on documentClosed', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'winc-eslint-live-'));
  try {
    // Create a minimal mock local eslint package in tmpDir/node_modules/eslint
    const eslintDir = path.join(tmpDir, 'node_modules', 'eslint');
    fs.mkdirSync(eslintDir, { recursive: true });
    fs.writeFileSync(
      path.join(eslintDir, 'package.json'),
      JSON.stringify({ name: 'eslint', version: '8.57.0', main: 'index.js' })
    );
    fs.writeFileSync(
      path.join(eslintDir, 'index.js'),
      `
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
      `
    );
    fs.writeFileSync(path.join(tmpDir, '.eslintrc.json'), '{}');
    const filePath = path.join(tmpDir, 'demo.js');
    fs.writeFileSync(filePath, 'var a = 1;\n');

    const child = cp.spawn(process.execPath, [path.join(PLUGIN_DIR, 'server.cjs')], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const received = [];
    const waitForMessages = (count, timeoutMs = 4000) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${count} messages, got ${received.length}`)), timeoutMs);
        const check = () => {
          if (received.length >= count) {
            clearTimeout(timer);
            resolve(received.slice(0, count));
          }
        };
        child.stdout.on('data', () => setImmediate(check));
        check();
      });

    child.stdout.on('data', createMessageParser((msg) => received.push(msg)));

    child.stdin.write(
      encodeMessage({
        jsonrpc: '2.0',
        method: 'winc/documentOpened',
        params: { document: 1, revision: 1, path: filePath, language: 'javascript', text: 'var a = 1;\n' },
      })
    );

    await waitForMessages(1);
    assert.equal(received[0].method, 'winc/setDiagnostics');
    assert.equal(received[0].params.files[0].path, filePath);
    assert.equal(received[0].params.files[0].revision, 1);
    assert.equal(received[0].params.files[0].items.length, 1);
    assert.equal(received[0].params.files[0].items[0].code, 'no-var');

    // Fix via incremental change and save immediately
    child.stdin.write(
      encodeMessage({
        jsonrpc: '2.0',
        method: 'winc/documentChanged',
        params: {
          document: 1,
          baseRevision: 1,
          revision: 2,
          changes: [{ start: { line: 1, column: 1 }, end: { line: 1, column: 4 }, text: 'const' }],
        },
      })
    );
    child.stdin.write(
      encodeMessage({
        jsonrpc: '2.0',
        method: 'winc/documentSaved',
        params: { document: 1, revision: 2, path: filePath, language: 'javascript' },
      })
    );

    await waitForMessages(2);
    assert.deepEqual(received[1].params.files[0].items, []);
    assert.equal(received[1].params.files[0].revision, 2);

    // Close document clears diagnostics
    child.stdin.write(
      encodeMessage({
        jsonrpc: '2.0',
        method: 'winc/documentClosed',
        params: { document: 1 },
      })
    );
    await waitForMessages(3);
    assert.deepEqual(received[2].params.files[0].items, []);

    child.stdin.write(encodeMessage({ jsonrpc: '2.0', method: 'winc/exit', params: {} }));
    await new Promise((resolve) => child.on('exit', resolve));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
