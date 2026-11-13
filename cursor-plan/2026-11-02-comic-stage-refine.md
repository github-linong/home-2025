# 漫剧工作台：阶段内 AI 优化与互动

## 目标

在立项、剧本、角色、分镜等**文本/结构化产出**上，支持基于 AI 的优化与多轮互动；不破坏现有「人工卡点 + append-only 历史」原则。视觉阶段（关键帧/镜头/配音）以「定向重生成 + 选片」为主，互动形态不同，本文分开定义。

## 范围

- 文本阶段：`brief` / `script` / `cast` / `shots`
- 统一「阶段对话 + 结构化补丁」能力
- 产出仍写入对应 `revisions[]`，可回滚指针

## 非目标

- 不做跨阶段自动连改（改剧本不自动重出分镜；仍靠打回/人工推进）
- 不做全项目无限聊天机器人替代阶段门禁
- v1 不对视频/音频做「自然语言改某一秒」的细剪

## 核心洞察

现有管线只有两种动作：**整阶段 generate** 与 **人工 PATCH**。缺的是中间态：

> 以当前 revision 为上下文，用自然语言提出意图 → AI 给出**可审阅的候选补丁** → 人确认后才落成新 revision。

这与「确认并进入下一阶段」正交：优化发生在阶段内部，不解锁下一阶段。

## 交互模型（推荐）

每个文本阶段右侧（或底栏）增加 **Refine 面板**，不是另开全局 Chat。

```mermaid
flowchart LR
  current[CurrentRevision] --> chat[StageChat]
  chat --> proposal[ProposalDraft]
  proposal -->|apply| newRev[NewRevision]
  proposal -->|discard| chat
  newRev --> current
```

三种用户动作：

1. **快捷优化**（一键）：更紧凑 / 更有冲突 / 更适合竖屏 / 补全角色动机……（预设 prompt）
2. **自由对话**：多轮，可追问「把第二场改成雨夜」
3. **应用 / 弃用提案**：只有 Apply 才 append revision；对话本身也 append 到 `threads` 便于回看

视觉阶段：

- 关键帧/镜头/配音：**针对单镜**「按这句话重生成」→ 仍 append asset，不覆盖旧候选
- 不把整段聊天绑在导出阶段

## 数据模型

在项目目录增加（或并入现有 json）：

```
{projectId}/
  threads/
    brief.json
    script.json
    ...
```

```json
{
  "stage": "script",
  "messages": [
    { "id": "...", "role": "user|assistant|system", "content": "...", "createdAt": "..." }
  ],
  "proposals": [
    {
      "id": "...",
      "fromRevisionId": "...",
      "status": "pending|applied|discarded",
      "summary": "缩短旁白并加强开场冲突",
      "patch": { "title": "...", "body": "...", "beats": [] },
      "jobId": "...",
      "createdAt": "..."
    }
  ]
}
```

- `messages`：append-only 对话
- `proposals`：结构化候选；`applied` 时写入对应 `script/cast/shots` 的新 revision，并记 `source: "refine"` + `proposalId`
- `brief` 无独立 script 文件时：proposal.patch 直接 patch project 字段（title/logline/stylePrompt/targetSeconds），并可选写 `brief.revisions[]`（建议补上，与其它阶段对齐）

## API（建议）

挂在现有 `/api/comic` 下：

- `GET /projects/:id/stages/:stage/thread`
- `POST /projects/:id/stages/:stage/refine`
  - body: `{ message?, preset?, scope? }`
  - 校验：阶段非 `locked`；`approved` 时默认拒绝（或要求先 reject）——与 regenerate 一致
  - 入队 text job；成功后解析为 proposal，stage 可保持 `reviewing`
- `POST /projects/:id/stages/:stage/proposals/:pid/apply`
- `POST /projects/:id/stages/:stage/proposals/:pid/discard`

单镜重生成可复用现有 generate + `shotIds`，额外带 `refineHint` 拼进 prompt。

## Prompt / 产出契约

Refine 系统提示强制：

1. 输入：当前 stage 的 canonical JSON + 用户意图 + 最近 N 轮对话
2. 输出：**仅 JSON** `{ summary, patch }`，patch schema 按阶段固定
3. 禁止输出「已自动应用到下一阶段」类承诺

阶段 patch schema：

| Stage | patch |
|--|--|
| brief | `{ title, logline, stylePrompt, targetSeconds }` |
| script | `{ title, body, beats[] }` |
| cast | `{ characters[] }`（保留已有 id / selectedRefIds） |
| shots | `{ shots[] }`（保留 id、selected* 指针；只改文案/时长/提示词） |

Cast/shots 优化时 **不得清空** `selectedRefIds` / `selectedFrameId` 等指针，除非用户明确要求重做视觉。

## 与门禁的关系

| 动作 | 是否改变 stage.status | 是否解锁下一阶段 |
|--|--|--|
| refine 出 proposal | 可维持/回到 reviewing | 否 |
| apply proposal | reviewing（若曾 approved 则需先 reject） | 否 |
| approve | approved → 解锁下一 | 是 |
| 打回 | draft + 后续 stale | 否 |

若用户在 **已确认** 阶段想优化：UI 引导「打回本阶段再优化」，避免静默改已批准内容导致下游 stale 不一致。

## UI 草图

- 中栏：当前产物编辑器（已有）
- 右栏：历史候选之上增加 Tab「对话 / 提案」
- 提案卡：summary + diff 摘要（改了哪些字段）+ 应用 / 弃用
- 快捷芯片：竖屏节奏、加强冲突、缩短 20%、统一人称……

## 实现步骤（若落地）

1. brief 也引入 `revisions`；thread/proposal store
2. refine 路由 + JSON patch 解析 + 单测（approved 拒绝；apply 追加 revision；指针保留）
3. 前端 Refine 面板（script 先做，再复制到 brief/cast/shots）
4. 帧/镜：`refineHint` 单镜重生成入口
5. 假上游测多轮 apply 后 currentRevisionId 正确

## 风险

- 多轮对话上下文膨胀：只送当前 revision + 最近 6～8 轮 + 当前 pending proposal
- 模型不守 JSON：沿用现有 fenced parse；失败则 proposal 不生成、消息里留原文供人手工改
- Cast 优化改名导致分镜 speaker 不一致：apply 时做 id 稳定；改名同步提示「建议检查分镜对白」

## 验收

- 剧本阶段两轮 refine，产生 2 条 proposal；只 apply 第二条后 revisions +1，对话历史仍在
- 已 approve 的剧本 refine 返回 409，直到 reject
- shots refine 不丢失 selectedFrameId
- 不触及 `/api/demo/studio` 与 `data/studio/`
