# Winc Plugins

[English](README.md) · 简体中文

每个插件独立放在 `plugins/<插件名>/`，可以单独加载或打包。

- [在终端打开](plugins/open-with-terminal/README.zh-CN.md) · [English](plugins/open-with-terminal/README.md) · 检测已安装的 macOS 终端，用所选终端打开目录。
- [Smart Console](plugins/smart-console/README.zh-CN.md) · [English](plugins/smart-console/README.md) · 在选中变量的下一行插入调试日志，支持自定义 JS/TS 日志文案和样式。

在仓库根目录运行以下命令。开发环境使用 Winc 0.3.1030 和 Node.js 22，无需安装 npm 依赖。

```sh
node --test tests/*.test.cjs
winc plugin check .
winc plugin pack plugins/smart-console -o ../smart-console-0.1.1.zip
```
