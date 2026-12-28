---
name: winc-plugin-publish
description: Winc 插件市场首次上架、更新版本、发布前预检、生成 Registry 注册 TOML、提交或跟踪收录 PR，以及排查审核失败。仅查询、预检或准备材料时保持只读。
---

# Winc 插件发布

从当前 Git 仓库根目录定位目标插件，核对实际发布远端。区分插件 ID、目录名和 GitHub 用户名。先查 [市场索引](https://raw.githubusercontent.com/DEEIX-AI/winc-registry/main/index.json)、[注册仓库](https://github.com/DEEIX-AI/winc-registry) 的 plugins/<id>.toml 及相关未合并 PR，按 ID 和来源路径核对。已收录同一版本或已有对应 PR 时复用结果，避免重复提交。仅查询状态可直接跳到末节。

## 提交前

1. 核对 [最新收录规则](https://github.com/DEEIX-AI/winc-registry/blob/main/.github/CONTRIBUTING.zh-CN.md)。检查 README、许可证正文和清单声明一致，权限与实际命令匹配，归档所需脚本、图标、翻译都在插件目录且已跟踪。检查敏感文件和再分发权限。缺少授权时询问用户，不能替作者选许可证。
2. 运行 `node --test tests/*.test.cjs`。从仓库根执行下列离线预检。它检查已提交的社区插件，未提交时先报告差异，不能用旧 HEAD 代替待发布内容。

   ```sh
   node .agents/skills/winc-plugin-publish/scripts/preflight.cjs plugins/<slug>
   ```

3. 首发沿用清单版本。更新需高于已收录的 SemVer，仅变更构建元数据不算升级。保留现有 ID、来源和署名。确认公开仓库、默认分支历史中可达的完整 SHA 及该提交内文件内容。离线预检无法验证远端。仅在获得相应授权后提交、推送或发 PR。不要把开发、预检或查询当成发布许可，勿擅自公开私有仓库。

## 注册

- 有 [winc-wp](https://github.com/Niox1337/wp) 和已登录的 gh 时，先确认 wp 的身份及帮助。用 `wp publish plugins/<slug> --dry-run` 核对差异，获授权后用 `wp publish plugins/<slug>`。首次注册无需额外 GitHub Release。更新时若使用 wp release，注意它会改版本和日志、提交、打标签，并可能推送及创建 Release，只在相应操作已获授权时使用。已升版时避免重复升版。
- 缺工具可用已授权的 GitHub 网页或官方 API。通过仓库元数据读取 full_name、owner.id、id、default_branch。沿用本人 fork，从上游 main 建独立分支，每个插件单独向 DEEIX-AI/winc-registry 的 main 提 PR。首次注册只新增 `plugins/<id>.toml`，更新仅修改相应注册文件，不改 index.json。按下面示意替换所有值，两个 ID 为整数。

  ```toml
  repository = "OWNER/REPO"
  owner_id = 123
  repository_id = 456
  path = "plugins/slug"
  version = "0.1.0"
  commit = "完整的上游提交 SHA"
  ```

- PR 写明上游提交链接、命令、权限、依赖和数据读写范围，列出实际测试结果。提交前检查差异只含目标注册文件。认证使用现有授权渠道，凭据不写入文件或输出。网络超时后先查分支、提交和 PR，再决定是否重试。

## 状态核验

核对 PR 链接、变更文件、检查结果及合并状态。可用 `wp publish plugins/<slug> --status` 或 GitHub PR 和 Actions 页面。action_required 时看运行详情，若待维护者授权则明确转告。失败时定位日志，修正后更新原 PR。区分已提交、待审核、已合并待索引和已上架。只有市场索引中 ID、版本及目标提交匹配才报告已上架。提供可直接打开的链接。
