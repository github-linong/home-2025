# Toonflow 本地部署 + 百炼接入

## 目标

在本机用 Docker（或 Bun）部署 Toonflow，配置百炼 API，便于试用漫剧工作流。

## 范围

- 克隆/启动 Toonflow，暴露本机 3000（若冲突则换端口）。
- 文本模型：DashScope OpenAI 兼容模式。
- 图像/视频：尽量配万相；若官方无内置模板，用自定义供应商或文档说明手工步骤。

## 非目标

- 改 Toonflow 源码做完整万相适配（除非必要最小补丁）。
- 公网暴露、鉴权加固。

## 验收

- 浏览器可打开 Toonflow。
- 文本模型测试通过（qwen）。
- 图像/视频：能配则测通；否则给出明确手工步骤。

## 完成记录（2026-11-03）

- 本机无 Docker：安装 Bun 1.4.3，克隆到 `/Users/lnmacmini/Projects/Toonflow-app`，`bun run build:server` + `start:server`。
- 服务：http://127.0.0.1:3000（已启动）。
- 文本：`customProviders.bailian` → DashScope compatible-mode + qwen-plus/max/flash。
- 媒体：自定义供应商 `bailianDashScope`（wan2.7-image-pro / t2v / i2v），Key 写入 `mediaProviderConfigs`。
- 说明：`Toonflow-app/START-LOCAL.md`。

## 修复：`developer` role 400（2026-11-03）

### 原因

pi-ai 在 `model.reasoning && supportsDeveloperRole` 时会把 system 写成 `developer`；百炼 OpenAI 兼容模式只允许 `system|assistant|user|tool|function`。

### 处理

1. 设置里把 bailian 各 qwen 的 `reasoningEfforts` 设为 `false`。
2. 源码补丁：`apps/server/src/utils/ai/index.ts`、`apps/server/src/agent/runtime/model.ts` —— DashScope URL 强制关闭 developer / reasoning effort，并对 payload 中的 `developer`→`system`。
3. 重建并重启：`bun run --filter '@toonflow/server' build` + `bun run start:server`。
4. 验收：`POST /api/ai/generate`（bailian / qwen-plus）返回 `ok`，无 400。

### 风险 / 未验证

- Agent 会话路径已同样关 developer，但未再走完整 Agent UI 回归。
- 万相图像/视频仍待单独冒烟。
