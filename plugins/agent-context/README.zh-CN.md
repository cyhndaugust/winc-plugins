# Agent Context

[English](README.md) · 简体中文

在 Winc 中选中代码，切换到同一项目的 Codex 或 Claude Code，直接问「这里为什么会报错？」。没有选择时附上光标所在行。无需打开面板、按快捷键或保存文件。

## 安装

需要 macOS 或 Linux、Winc 0.4.0+、PATH 中的 Python 3.9+，以及支持 UserPromptSubmit 的客户端。

1. 在 Winc 的「设置 → 插件 → 添加插件」中选择 ZIP，或加载本目录作为开发插件。启用并批准运行 python3 和读取工作区文件。在 Winc 中打开项目文件夹和一个文本文件。
2. 在本目录运行以下命令。也可先解压 ZIP 再进入包含 setup.py 的目录。只接入一个客户端时可将 both 换成 codex 或 claude。

   ```sh
   python3 setup.py both
   ```

3. 在相同配置目录下启动 Codex CLI，执行 `/hooks`，核对并信任指向 `~/.winc-agent/hook.py` 的 UserPromptSubmit。未信任时 Codex 会跳过它。重启 Codex 桌面端或 Claude Code，打开同一项目的新会话。客户端可能要求另行审核 Hook。

安装脚本复制 Hook 到 ~/.winc-agent，合并 ~/.codex/hooks.json 和 ~/.claude/settings.json，支持 CODEX_HOME 和 CLAUDE_CONFIG_DIR。修改已有配置前会在旁边创建 .bak- 开头后缀的备份。更新插件后重新运行安装命令。卸载时运行 `python3 setup.py both --remove`，再禁用 Winc 插件。脚本保留备份及本地 Hook 文件。

## 验证与边界

- 在项目根目录运行以下命令查看本次会附加的内容。输出仅在本机显示，空输出表示本次未关联。若没有输出，检查工作目录、插件权限和 Python 版本。桌面端请使用本地项目，独立工作树需要在 Winc 中打开对应目录。

  ```sh
  printf '%s' '{"hook_event_name":"UserPromptSubmit","cwd":"'"$PWD"'"}' | python3 -I ~/.winc-agent/hook.py
  ```

- 只有 Winc 在 `state.json` 的 `last` 中记录的最近聚焦项目与 Agent 匹配时，才会附加当前主选区或整行、相对路径、行号和修改状态，包括尚未保存的编辑。超过 6000 个 UTF-8 字节只传位置。仅支持有路径的本地文本文件，受 Winc 缓冲区大小限制。Agent 可在项目子目录运行，向上查找止于最近的 Git 根目录。无法读取焦点记录、读取期间项目改变或项目不匹配时跳过，不回退到后台项目。焦点以 Winc 写入状态的时间为准，快速切换时可能有延迟。同项目多窗口以最近的选区事件区分。
- 插件通过当前用户私有目录中的 Unix 套接字按需读取，不缓存源码。常见敏感文件如 .env、.pem 和 .key 会被跳过。过滤不能识别所有密钥，普通代码里的秘密仍可能进入模型请求和会话历史。处理敏感内容前请禁用插件。
- 这是对话上下文，界面不一定显示附件。已用模拟 Winc 消息和本地模拟模型检查 Codex Desktop 自带的 app-server 0.180.0-alpha.5.1 与 Claude Code CLI 2.1.357 的请求。尚未验证完整桌面界面流程。
