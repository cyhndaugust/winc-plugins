# Smart Console

[English](README.md) · 简体中文

在一条完整语句中选中变量或点分属性，按 **Ctrl + Option + L**（Windows/Linux 为 **Ctrl + Alt + L**），也可以在命令面板选择「Smart Console：插入调试日志」。

例如在 order-detail.ts 第 128 行选中 orderInfo：

```ts
const orderInfo = getOrder()
console.log('🚀 [order-detail.ts:128] orderInfo:', orderInfo)
```

日志沿用原行缩进。文件名和行号指插入时的变量位置。

| 文件 | 选中 user 时生成的代码 |
| --- | --- |
| JS、TS，含 JSX、TSX 和模块扩展名 | `console.log('🚀 [app.ts:8] user:', user)` |
| Python 3.8+ | `print(f'{user=}')` |
| Rust | `dbg!(&user);` |
| Go | `fmt.Printf("user: %+v\n", user)` |

## 安装

1. 使用 Winc 0.3.1030 或以上版本，确保 Winc 能在 PATH 中找到 Node.js（建议 22）。
2. 在「设置 → 插件 → 添加插件」选择 ZIP 压缩包，或选择「加载开发插件」并指定包含 plugin.json 的 smart-console 目录。
3. 启用插件并允许 Node.js 运行随附的 insert.cjs。快捷键冲突时可在快捷键设置中重绑。

## 使用限制

- 仅处理主选区。选中单行变量或属性，例如 user.id。空选区、跨行、函数调用和下标表达式会提示错误。
- 插件通过标准输入读取当前编辑器全文，成功后用结果替换编辑器内容，不直接读写源码文件，也不自动保存。
- 按物理行插入，不解析语法。请避开多行语句中间、提前返回和控制流头部。Go 需要自行导入 fmt，Rust 类型需实现 Debug。
