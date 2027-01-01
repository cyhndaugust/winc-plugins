# ESLint 实时诊断

[English](README.md) · 简体中文

在 Winc 中打开、编辑和保存 JavaScript、TypeScript 和 Vue 文件时，使用项目本地安装的 `eslint` 及其配置实时展示报错与警告。

## 依赖要求

- Winc 0.4.0 及以上版本
- `PATH` 中可用的 Node.js
- 项目 `node_modules` 中已安装 `eslint`（兼容 ESLint 8 `.eslintrc.*` 与 ESLint 9 `eslint.config.*`）

## 权限说明

- `process`（`node ${plugin:dir}/server.cjs`）：启动常驻 Node.js 进程执行实时校验。
- `file`（`workspace`）：接收当前工作区已打开/修改的文档并上报诊断信息。

## 设置项

- **启用实时诊断**（`enabled`，默认 `true`）：无需卸载或禁用插件即可随时开关实时诊断。
- **编辑防抖（毫秒）**（`debounceMs`，默认 `300`，范围 `0–5000`）：停止输入后等待多久触发重新校验，大文件项目可适当调大。
- **显示状态栏信息**（`showStatus`，默认 `true`）：在状态栏显示当前文件的 ESLint 状态、问题数、耗时和配置异常提示。

## 工作方式

- 打开或保存受支持文件（`javascript`、`jsx`、`typescript`、`tsx`、`vue`）时立即运行 ESLint。
- 编辑过程中按防抖延迟触发，并按项目根目录复用缓存的 `ESLint` 实例（最多缓存 8 个项目根，LRU 淘汰），避免每次校验冷启动 Node 和重复加载规则。
- 检测到 ESLint 配置文件（含向上继承的祖先目录配置）、`.eslintignore` 或 `package.json` 更新时自动重建 `ESLint` 实例。
- 切换到非受支持文件、关闭文件或切换工作区时自动清空对应诊断并隐藏状态栏项。

## 数据、隐私与安全

- 仅在本地读取已打开工作区文档的内存文本、当前工作区内的 `node_modules/eslint` 以及 ESLint 配置文件（注：ESLint 8 的 `.eslintrc.*` 仍会按默认规则向上继承工作区外的祖先配置，除非配置中声明 `root: true` 或使用 ESLint 9 Flat Config）。
- 不向磁盘写入文件，也不在磁盘缓存源码。
- 不发起任何网络请求，不向任何外部服务发送数据。
- **仅对可信项目启用**：ESLint 会加载工作区本地的 `node_modules/eslint`、插件、解析器及 JavaScript 配置文件（`eslint.config.*`、`.eslintrc.js`），这意味着打开文件时会以当前用户权限执行项目提供的代码。请仅在可信工作区中启用本插件。

## 使用限制

- 仅支持本地工作区文件（跳过 SSH 远程文件、当前工作区外的文件、未保存的临时草稿和超过 2 MiB 的超大文件）。
- 项目中未安装本地 `node_modules/eslint` 时静默跳过。
- 修改被 `eslint.config.*` 或 `.eslintrc.js` 导入的子模块（如外部 `rules.mjs`）不会自动触发缓存热更新或刷新 Node 模块缓存；需切换工作区或重启插件以生效。
- 仅提供实时诊断，不包含自动修复；自动修复请配合 `winc.javascript` 或项目脚本使用。
