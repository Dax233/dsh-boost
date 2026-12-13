# dsh-boost

DeepSeek Harness（DSH）的 `/boost` 原生技能手势插件：把复杂编码与排查任务收束成结构化多轮子代理编排（调研 → 编码 → 验证 → 汇报），无宿主斜杠命令冲突、无后台常驻进程、无前端面板注入。

## 功能特点

- **原生 `/boost` 技能手势**：在输入框选择或输入 `/boost <任务描述>`，直接进入纪律驱动的分支验证流程。
- **零侵入设计**：无服务端端口、无面板 UI、无后台定时器；仅注册轻量的 `agent/pre-step` 门禁与自动兜底机制。
- **技能幂等自安装**：启动时自动将内置 `skills/boost/SKILL.md` 安装到 `$DSH_HOME/skills/boost/`，不覆盖用户手动修改过的副本。

## 安装

### 方式一：DSH Desktop 图形界面（推荐）

1. 打开 DSH Desktop **插件 → 添加插件**；
2. 输入 `github:Dax233/dsh-boost`（或 `https://github.com/Dax233/dsh-boost`）并安装；
3. 重启 DSH Desktop 后即可生效。

### 方式二：CLI 命令行

```powershell
dsh plugin --profile desktop add github:Dax233/dsh-boost
```

## 使用

在会话中输入：

```text
/boost 修复登录态失效问题并补齐回归测试
```

## 卸载

```powershell
dsh plugin --profile desktop remove @dsh-agy/dsh-plugin-boost
```

如需一并移除技能文件，可手动删除 `$DSH_HOME/skills/boost/`。

## 兼容性与许可

- **DSH**：`>= 0.2.2-rc.3`（已在 `0.2.2-rc.5` 与 **`0.3.0-rc.1`** 桌面端实测通过；0.3.0 的 `window.__ModuleLoader__.load` 客户端契约、`sidebar.right.*` slot 与工具注册表未变）
- **Node.js**：`>= 20`（零外部运行时依赖）
- **License**：[MIT](./LICENSE)
