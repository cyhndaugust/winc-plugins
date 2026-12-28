const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { readFileSync, realpathSync } = require('node:fs')
const { relative } = require('node:path')

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
assert(process.argv[2], '请指定插件目录')
process.chdir(realpathSync(process.argv[2]))
const path = relative(git('rev-parse', '--show-toplevel'), process.cwd())
assert.match(path, /^plugins\/[^/]+$/, '目录应为 plugins/<slug>')
const manifest = JSON.parse(readFileSync('plugin.json', 'utf8'))
for (const key of ['id', 'name', 'version', 'winc', 'license']) {
  assert(typeof manifest[key] === 'string' && manifest[key].trim(), '缺少清单字段 ' + key)
}
assert.equal(manifest.manifestVersion, 1)
assert.equal(manifest.type, 'declarative')
for (const file of ['README.md', 'LICENSE']) {
  assert(readFileSync(file, 'utf8').trim(), file + ' 不能为空')
}
execFileSync('winc', ['plugin', 'check', '.'], { stdio: 'inherit' })
assert(!git('status', '--porcelain', '--untracked-files=all', '--', '.'), '插件目录有未提交更改，HEAD 不代表当前版本')
git('ls-files', '--error-unmatch', 'plugin.json', 'README.md', 'LICENSE')
console.log(JSON.stringify({ id: manifest.id, path, version: manifest.version, license: manifest.license, localHead: git('rev-parse', 'HEAD') }, null, 2))
