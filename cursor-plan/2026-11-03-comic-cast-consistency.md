# 关键帧角色形象一致性

## 目标

关键帧生成必须稳定依赖角色定妆图，避免人物形象每镜漂移过大。

## 范围

- 确认「角色」阶段默认要求每位角色已选用至少一张定妆图。
- 生成关键帧前硬校验：缺定妆则拒绝，并返回可读错误。
- 关帧请求优先注入角色定妆参考（每角色主图），再视额度加入衔接末帧。
- Prompt 强调锁定发型/五官/服装与参考图一致，并写入角色 visualPrompt。
- UI：角色确认提示、关键帧阶段缺定妆时的引导。

## 非目标

- 换模型或换百炼 API 协议。
- 按分镜自动裁剪「本镜出场角色」的高级关联（可后续加 characterIds on shot）。
- 强制重跑已有历史关键帧。

## 步骤

1. schema / approve：`requireCastRefs` 对 cast 默认 true。
2. frames generate：无定妆则 `cast_refs_required`。
3. `collectCharacterRefDataUrls` + 注入顺序：定妆优先。
4. `framePrompt` 强化一致性指令。
5. UI approve body + hint；补单测。

## 风险 / 开放问题

- 参考图槽位最多 4：多角色时 continuity 可能被挤掉（接受；身份优先）。
- 定妆本身风格漂移仍会传导到关键帧。

## 验收

- 无选用定妆时 approve cast / generate frames 失败且提示明确。
- 有定妆时 frames job 的 media.images 含定妆 data URL。
- 现有 continuity / refine 测试不回归。

## 完成记录（2026-11-03）

- cast 确认默认 `requireCastRefs`；frames 生成硬校验定妆。
- 参考图顺序：定妆优先（≤3），衔接末帧占余位。
- prompt + negative_prompt + thinking_mode 强化身份锁定。
- UI 提示未选用角色；测试 20/20 通过。
