# 关键帧 / 镜头交错生成

## 目标

允许「镜 N 关键帧 → 镜 N 视频 → 镜 N+1 关键帧」连续衔接，不再要求整段关键帧全部确认后才能生成任何镜头。

## 范围

- `shots` 确认后同时解锁 `frames` 与 `clips`。
- `canGenerate(clips)` 不再依赖 `frames === approved`；按镜检查已选关键帧。
- UI 提示改为中文、说明可交错。
- 整段 approve 规则不变：确认关键帧仍需每镜有首帧；确认镜头仍需每镜有成片。

## 非目标

- 取消人工确认。
- 合并 frames/clips 为单阶段。

## 验收

- shots 批准后即可单镜生成 clip（该镜需已选关键帧）。
- 未批准全部关键帧时不再出现 `frames must be approved before generating clips`。
- 现有 gate / continuity 测试更新并通过。

## 完成记录（2026-11-03）

- `PREV_STAGE.clips` → `shots`；shots 确认后并行解锁 frames/clips。
- 确认镜头仍要求关键帧已确认；生成不再被挡住。
- 旧项目 heal：shots 已确认但 clips 仍 locked 时自动解锁。
- 提示改为中文；api2 已重启。

## UI 澄清（同日）

- 生成本镜视频 ≠ 必须衔接上一镜；衔接是可选增强。
- 镜头页不再出现「请先去镜头阶段」自指文案；改为定位上一镜 / 可选提取。
- 已成片的镜提供「提取末帧 → 下一镜首帧」出口。
