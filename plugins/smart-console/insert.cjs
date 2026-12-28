const { readFileSync } = require('node:fs')
const { basename, extname } = require('node:path')

function logStatement(file, line, name) {
  switch (extname(file).toLowerCase()) {
    case '.py': return `print(f'{${name}=}')`
    case '.rs': return `dbg!(&${name});`
    case '.go': return `fmt.Printf("${name}: %+v\\n", ${name})`
    case '.js': case '.jsx': case '.mjs': case '.cjs':
    case '.ts': case '.tsx': case '.mts': case '.cts': {
      const label = JSON.stringify(`🚀 [${basename(file)}:${line}] ${name}:`).slice(1, -1).replaceAll("'", "\\'")
      return `console.log('${label}', ${name})`
    }
    default: throw new Error('暂不支持此文件类型')
  }
}

function insert(text, file, line, start, endLine, end) {
  const lines = text.split('\n')
  if (line !== endLine || !lines[line - 1] || start < 1 || end <= start) {
    throw new Error('请选中单行变量或属性，例如 order.id')
  }
  const source = lines[line - 1].replace(/\r$/, '')
  // Winc 的列号从 1 开始，按 Unicode 码点计数。
  const chars = Array.from(source)
  const name = chars.slice(start - 1, end - 1).join('').trim()
  if (end > chars.length + 1 || !/^[\p{ID_Start}_$][\p{ID_Continue}$]*(?:\.[\p{ID_Start}_$][\p{ID_Continue}$]*)*$/u.test(name)) {
    throw new Error('请选择变量或点分属性，不支持函数调用和复杂表达式')
  }
  const indent = source.match(/^[ \t]*/)[0]
  const newline = lines[line - 1].endsWith('\r') || (line === lines.length && text.includes('\r\n')) ? '\r\n' : '\n'
  lines[line - 1] = source + newline + indent + logStatement(file, line, name) + lines[line - 1].slice(source.length)
  return lines.join('\n')
}

const [, , file, ...positions] = process.argv
try {
  process.stdout.write(insert(readFileSync(0, 'utf8'), file, ...positions.map(Number)))
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
