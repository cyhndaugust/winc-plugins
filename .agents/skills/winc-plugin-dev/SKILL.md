---
name: winc-plugin-dev
description: 创建、修改、迁移、调试、测试或打包 Winc 编辑器插件，包括从 VS Code 扩展迁移功能、编写 plugin.json 和生成本地安装 ZIP。发布或查询市场状态时使用 winc-plugin-publish。
---

# Winc 插件开发

从当前 Git 仓库根目录工作。读取项目指令、README、相关插件和测试，检查 Git 状态。按功能或清单 ID 定位目标，保留已有 ID。本仓库新插件沿用 `im7daniel.<slug>` 和 `plugins/<slug>/`，先查重。

## 创建与实现

- 对照 [Winc 插件手册](https://winc.si/zh-cn/manual/plugins/)、[清单规范](https://winc.si/schema/plugin.schema.json) 和本机 `winc plugin --help` 确认支持范围。优先使用声明式命令、片段、菜单和已有 CLI。VS Code 的片段、语言配置和主题可用 `winc plugin import-vscode <扩展目录> -o <新目录>`，核对未转换项及再分发许可。运行时 API 需重新设计。
- 新建时在仓库根运行 `winc plugin new im7daniel.<slug> -o plugins/<slug>`，只写入新目录。清理示例 git-status、权限、图标、翻译和文档，避免残留无关入口。按实际需要设置最低 Winc 版本、命令可见条件和快捷键，检查冲突。
- 参考本仓库 Smart Console 的 plugin.json、insert.cjs 和 tests/smart-console.test.cjs。插件资源全部放在插件目录，脚本通过 `${plugin:dir}` 定位。外部程序用最小 process 权限、独立 args 和 shell=false。代码正文走 stdin，错误写 stderr 并非零退出，替换模式失败时 stdout 保持为空。避免把选区拼入 shell。
- 文本变换要核对行列基准、Unicode、CRLF、缩进、末尾换行、空选区及非法输入。只在确实需要整篇改写时使用 replaceDocument。README 说明工具依赖、权限、操作示例和限制，同步更新根目录中英文插件列表。准备上架时核对 license 和 LICENSE，按已有授权选择，别把其他插件的授权直接沿用。

## 双语支持

仓库和插件均以英文 README.md 为默认入口，与简体中文 README.zh-CN.md 互链。两版同步更新示例、命令和限制。

沿用 Smart Console 的 locales/en-US.json 和 locales/zh-CN.json，保持翻译键一致。plugin.json 中的描述和命令标题用 %key% 引用。脚本有用户可见提示时，通过环境变量传入 ${app:locale}，中文使用简体中文，其余或缺失时使用英文。测试覆盖翻译键一致性、中英文提示和英文回退。

## 验收

运行 `node --test tests/*.test.cjs` 和 `winc plugin check .`。为新增逻辑补至少一个成功和一个失败用例。打包时用 `winc plugin pack plugins/<slug> -o <新路径>.zip`，用 `unzip -l` 确认资源齐全，避免依赖隐藏文件或软链接。需要界面验证时从设置 → 插件 → 添加插件 → 加载开发插件，验证触发条件、快捷键和撤销。分别说明已跑的检查和未实测的交互。

只开发或打包时不提交、不推送、不上架。用户还要求发布时使用 $winc-plugin-publish。
