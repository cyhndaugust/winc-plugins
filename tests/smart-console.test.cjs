const { test } = require('node:test')
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const path = require('node:path')
const plugin = path.resolve(__dirname, '../plugins/smart-console')
const { contributes } = require(path.join(plugin, 'plugin.json'))

function run(input, file, line, start, endLine, end, locale = 'en-US', settings = {}) {
  const { args, env: bindings } = contributes.commands[0]
  const env = { ...process.env, SMART_CONSOLE_LOCALE: locale }
  for (const { key, default: value } of contributes.settings) {
    const variable = Object.keys(bindings).find(name => bindings[name] === '${setting:' + key + '}')
    assert.ok(variable, key)
    env[variable] = settings[key] ?? value
  }
  const script = args[0].replace('${plugin:dir}', plugin)
  return spawnSync(process.execPath, [script, file, line, start, endLine, end], {
    input, encoding: 'utf8', env
  })
}

for (const [file, source, start, end, expected] of [
  ['order-detail.ts', '  const orderInfo = 1', 9, 18, "  console.log('🚀 [order-detail.ts:2] orderInfo:', orderInfo)"],
  ["a'b.jsx", '/*🚀*/ user.id', 7, 14, "console.log('🚀 [a\\'b.jsx:2] user.id:', user.id)"],
  ['app.py', '  用户 = 1', 3, 5, "  print(f'{用户=}')"],
  ['main.rs', '\tlet user = 1;', 6, 10, '\tdbg!(&user);'],
  ['main.go', '\tuser := 1', 2, 6, '\tfmt.Printf("user: %+v\\n", user)']
]) {
  test(file, () => {
    for (const eol of ['\n', '\r\n']) {
      for (const tail of ['', eol, eol + 'next']) {
        const before = eol + source
        const result = run(before + tail, file, 2, start, 2, end)
        assert.equal(result.status, 0, result.stderr)
        assert.equal(result.stdout, before + eol + expected + tail)
      }
    }
  })
}

test('空选区、跨行、函数调用和越界时不输出替换文本', () => {
  for (const range of [[1,1,1,1], [1,1,2,2], [1,1,1,6], [1,1,1,9]]) {
    const result = run('foo()\nx', 'app.js', ...range)
    assert.equal(result.status, 1)
    assert.equal(result.stdout, '')
  }
})

test('中英文命令和错误提示使用相同的翻译键，其他语言回退到英文', () => {
  const en = require('../plugins/smart-console/locales/en-US.json')
  const zh = require('../plugins/smart-console/locales/zh-CN.json')
  assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort())
  assert.equal(contributes.commands[0].env.SMART_CONSOLE_LOCALE, '${app:locale}')
  for (const [locale, messages] of [['zh-CN', zh], ['en-US', en], ['fr-FR', en]]) {
    assert.equal(run('foo', 'a.js', 1, 1, 1, 1, locale).stderr.trim(), messages['error.selection'])
    assert.equal(run('foo()', 'a.js', 1, 1, 1, 6, locale).stderr.trim(), messages['error.expression'])
    assert.equal(run('foo', 'a.txt', 1, 1, 1, 4, locale).stderr.trim(), messages['error.file'])
    assert.equal(run('foo', 'a.py', 1, 1, 1, 4, locale).stdout, "foo\nprint(f'{foo=}')")
  }
})

test('JS/TS 自定义文案、图标、配色和 CSS', () => {
  const settings = {
    template: 'Line:{line} {icon} 订单 {name}', icons: '🍏, 🍎',
    fontColors: ' #fff,', backgroundColors: '#333', style: 'font-size:16px'
  }
  const result = run('user.id', 'app.tsx', 1, 1, 1, 8, 'zh', settings)
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /^user\.id\nconsole\.log\('%cLine:1 (🍏|🍎) 订单 user\.id', 'color:#fff;background:#333;font-size:16px', user\.id\)$/)
  assert.equal(run('user', 'app.js', 1, 1, 1, 5, 'zh', { ...settings, template: '' }).stdout,
    'user\nconsole.log(user)')
  assert.equal(run('user', 'app.py', 1, 1, 1, 5, 'zh', settings).stdout, "user\nprint(f'{user=}')")
  const invalid = run('foo()', 'app.js', 1, 1, 1, 6, 'zh', settings)
  assert.equal(invalid.status, 1)
  assert.equal(invalid.stdout, '')
})

test('文案和 CSS 按字符串转义，格式符不占用变量参数', () => {
  const settings = { template: "it's %s\n{name}", style: "font-family:'Mono'" }
  assert.equal(run('x', 'a.js', 1, 1, 1, 2, 'en', settings).stdout,
    "x\nconsole.log('%c%s', 'font-family:\\'Mono\\'', 'it\\'s %s\\nx', x)")
})
