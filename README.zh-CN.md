# OpenKodo Provider for CodexBar

[English](README.md)

面向 [CodexBar](https://github.com/steipete/CodexBar) 的独立单文件本地 Provider 插件（`openkodo.ts`），用于在菜单栏监控 [OpenKodo](https://openkodo.ai) 套餐额度。零运行时依赖，无需 Fork CodexBar。

> **非官方声明：** 本项目为第三方独立集成，与 OpenKodo 或 CodexBar 官方无隶属或认证关系。
>
> **验证状态：** 已在未修改的 macOS 官方 CodexBar `v0.87.0` 中实测连通 `https://api.openkodo.ai/api/plugin/usage`，并通过离线 TypeScript 类型检查与沙箱单元测试。

## 兼容性

- **CodexBar：** `v0.87.0` 及以上（macOS App 与 macOS CLI；Linux CLI 尚未实测）
- **运行方式：** 单个原始 TypeScript 文件（`openkodo.ts`），由 CodexBar 内置 Sucrase + QuickJS-NG 引擎直接加载；普通用户无需安装 Node.js 或 OpenKodo CLI

## 功能

- **套餐占用比例窗口**（不展示美元余额或虚拟 credits）：
  - **5 hours**（`primary`，`300` 分钟）
  - **7 days**（`secondary`，`10080` 分钟）
  - **Plan**（`tertiary`，重置时间来自 `period_end`；仅当接口同时提供有效 `period_start` 与 `period_end` 时计算实际周期分钟数，不硬编码 30 天）
- **5 小时请求保护上限**：在 **Details** 中展示真实请求计数（`used / limit`）与进度条（优先单模型 `model_window`，兼容 `model_windows` 数组去重及 24 行上限提示，回退 `requests_5h` / `requests_limit_5h`）
- **账号信息**：仅展示接口返回的邮箱（`identity.email`）、登录方式（`API Key`）与套餐名（存在时展示，不将缺失套餐改写为 `No plan`）
- **Dashboard 快捷入口**：固定链接 `https://openkodo.ai/dashboard`，仅在手动点击时在默认浏览器打开
- **CodexBar 原生体验**：支持 Merge Icons 独立标签（`topLevel: true`）、Overview、已用/剩余显示切换、浅/深色外观与宿主原生刷新/错误提示

## 安装

请优先从版本化的 [GitHub Releases](https://github.com/LucisUrbe/codexbar-openkodo/releases) 下载，不建议执行 `curl | sh`：

1. 从 GitHub Release 下载 `openkodo.ts` 与 `SHA256SUMS`。
2. 校验哈希并审阅源代码：
   ```bash
   shasum -a 256 -c SHA256SUMS
   ```
3. 打开 CodexBar 的 **Settings → Plugins → Install…** 并选择 `openkodo.ts`（或复制到 `~/.config/codexbar/providers/`）。
4. 在 CodexBar 权限审批界面核对并批准权限。
5. 在插件设置中填写 OpenKodo API Key（`ok_live_...`）并启用 **OpenKodo**。

### 获取 OpenKodo API Key

登录 OpenKodo 控制台，在 **Dashboard → API keys** 创建 API Key（以 `ok_live_...` 开头）。

若使用 CodexBar CLI（`codexbar plugins fetch openkodo`），在交互式终端完成首次审批后，可通过 CodexBar 官方环境变量按需注入密钥：

```bash
CODEXBAR_PLUGIN_OPENKODO_API_KEY="ok_live_..." codexbar plugins fetch openkodo
```

请勿将真实密钥写入命令历史、日志或截图。

## 权限与安全

安装 `openkodo.ts` 时，CodexBar 审批页仅会请求以下最小权限：

| 权限项 | 值 | 用途 |
| --- | --- | --- |
| 网络 Origin | `https://api.openkodo.ai` | 每次刷新仅发一次只读 `GET /api/plugin/usage` |
| 凭据认证 | `Bearer`（绑定安全设置 `API_KEY`） | 由宿主自动注入，插件代码不读取密钥 |
| 能力声明 | `http-status` | 精确区分 `401` / `402` / `403` / `429` / `5xx`，不回显原始响应 |
| Dashboard 链接 | `https://openkodo.ai/dashboard` | 仅在用户点击时于浏览器打开 |

本插件**不申请** `browser-cookies`、`persistent-storage`、本地文件读取，也不请求旧域名 `api.openkodo.dev` 或模型目录接口。详见 [SECURITY.md](SECURITY.md)。

## 菜单栏指标选择

默认情况下，CodexBar 的 **Auto** 菜单栏指标通常优先展示 7 天窗口（否则取首个可用窗口）。可随时在宿主中切换，无需重新拉取：

1. 打开 **Settings → Plugins → OpenKodo**。
2. 将 **Menu bar metric** 切换为 **Auto**、**Primary**（`5 hours`）、**Secondary**（`7 days`）或 **Tertiary**（`Plan`）。
3. 已用 / 剩余比例及显示舍入由 CodexBar 全局显示偏好决定，插件仅上报 `usedPercent`。

## 额度与重置语义说明

- **按套餐占用比例展示：** 对齐 OpenKodo 官方 Magpie 插件（`v0.3.5+`），所有套餐窗口均为 `0–100%` 已用比例并截断至两位小数；旧 `*_micros` 字段仅在直接百分比缺失或无效时作为比值回退，不输出美元或虚拟 credits。
- **重置时间：** 优先按服务端返回的 `resets_5h_at`、`resets_7d_at`、`period_end` 展示；仅当显式重置字段缺失或无效时，按旧字段 `oldest_5h + 5h`、`oldest_7d + 7d` 推导。缺失、零值、负值或占位日期（如 `0001-01-01T00:00:00Z`）将被省略，绝不伪造重置时间。
- **固定块与滚动窗口差异提示：** OpenKodo 官方 Magpie 插件将 5h/7d 定义为按套餐起点划分的固定块，而 `openkodo-cli` 文档描述为滚动释放。在未经过真实跨重置窗口观测前，本插件仅如实展示服务端时间戳，不作自动清零承诺。

## 已知限制

- 本地 CodexBar 插件不支持 WidgetKit 桌面小组件及仅限内置 Provider 的界面。
- 本插件仅负责只读套餐额度监控，不包含模型目录、价格、推理路由或多账号聚合。
- 插件无自动更新器；升级时请手动下载新版本 `openkodo.ts` 替换安装，若权限清单变化需按宿主要求重新审批。
- 若未来 CodexBar 内置官方 `openkodo` Provider，请删除本第三方插件并迁移至内置版本，切勿通过修改插件 ID 绕过冲突。

## 卸载

打开 CodexBar 的 **Settings → Plugins**，选中 **OpenKodo** 并点击 **Delete…**。宿主会自动清理插件文件、TypeScript 编译缓存、审批记录、设置密钥与历史数据。

## 本地开发与验证

仅开发和 CI 环境需要 Node.js（v22+ / LTS 24）：

```bash
npm ci
npm run check
```

`npm run check` 会依次执行：
- `npm run typecheck`：基于固定版本 `types/codexbar-plugin.d.ts`（CodexBar `v0.87.0`）执行严格类型检查
- `npm test`：在隔离沙箱 VM 中执行离线测试（`tests/usage.test.mjs`）并校验 CodexBar 快照约束
- `npm run check:release`：校验 QuickJS/Sucrase 语法兼容性、敏感信息边界与 Manifest 最小权限约束

## 致谢与许可

- 本项目源码采用 [MIT License](LICENSE)。
- 类型声明（`types/codexbar-plugin.d.ts`）源自 [CodexBar](https://github.com/steipete/CodexBar)（`v0.87.0`，MIT）。
- 业务语义与域名迁移参考 [OpenKodo-magpie-plugin](https://github.com/OpenKodo/OpenKodo-magpie-plugin) 与 [openkodo-cli](https://github.com/OpenKodo/openkodo-cli)（MIT）。
- 完整第三方声明与许可文本见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
