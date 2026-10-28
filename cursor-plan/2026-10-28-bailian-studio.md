# 百炼模型测试台

## 目标

做一个独立测试页，能调用百炼的文本、图片、视频、语音模型。任务在服务端异步执行并落盘，页面关掉再打开仍能看到进度和产物，且可以同时跑多个任务。每个模态默认选中当前质量最好的模型，并暴露该模型的常用参数；支持水印的模型默认关闭水印。

## 范围

- 新页面 `/demos/bailian-studio`，新接口 `/api/demo/studio`。
- 文本：`qwen-max`（默认）、`qwen-plus`、`qwen-flash`。
- 图片：`wan2.7-image-pro`（默认，可选参考图）、`qwen-image-2.0`（可选参考图）、`z-image-turbo`（纯文生图）、`wan2.6-image`（改图，必填 1–4 张原图）。
- 视频：`wan2.7-t2v`（默认）、`happyhorse-1.1-t2v`、`wan2.6-t2v`；另加 `wan2.7-i2v` / `happyhorse-1.1-i2v`（首帧必填）、`wan2.7-r2v-2026-06-12`（1–5 张参考图）。
- 语音：`cosyvoice-v3-plus`（默认）、`cosyvoice-v3-flash`。
- 参数按模型动态渲染。图片和视频里支持水印的模型带「添加水印」开关，默认关闭，请求显式带 `watermark: false`。
- 参考图以 data URL 或 http(s) 提交，单张 ≤6MB；studio JSON 上限 40mb。公开任务只回 `mediaCount`，提交后清掉 `media` 避免 base64 落盘膨胀。
- 任务写入 `apps/api2/data/studio/`（已在 gitignore）。异步任务只提交并记下 `task_id`，后台轮询，成功后把文件下载到本地。
- 保留现有 `/demos/image-gen` 与 `/demos/video-gen`，不改它们的请求语义。

## 非目标

- 不做视频文件编辑（videoedit）。「改图」只指图片编辑。
- 不在百炼侧取消已提交任务。本地删除只删记录和已下载文件。
- 不把 API Key 送到浏览器，不加新的第三方依赖。

## 步骤

1. 模型目录与参数校验（纯数据）。
2. 文件型任务库：`jobs.json` + `files/`。
3. 后台执行器：提交、轮询、下载、失败重试直到超时。进程重启后继续轮询未完成任务。
4. HTTP：`GET /models`、`GET/POST /jobs`、`GET /jobs/:id`、`GET /jobs/:id/file/:index`、`DELETE /jobs/:id`。
5. 测试页：四种模态、推荐模型、动态参数、任务列表轮询。
6. 用假 DashScope 测队列、水印字段、持久化和多任务。浏览器只验证表单和任务列表，不实发视频。

## 风险

- `qwen-max`、`cosyvoice-v3-plus` 若账号未开通，任务会失败并显示上游错误，可改选同列表里的 flash。
- 水印参数只加在万相视频、Wan 2.7 图片和 Qwen Image 上。Z-Image 与文本、语音没有该参数，界面不显示开关。
- 服务端进程停着时不会轮询。任务记录还在，进程起来后会继续。百炼结果 URL 大约一天过期，停机超过这个时间可能下不下来。
- 公开页会消耗百炼额度。沿用按 IP 限流，不能替代登录配额。

## 验收

- 提交后接口立即返回，不等待视频生成结束。
- 同时提交两个任务，两个都会进入运行，而不是串成一个长请求。
- 重启读取同一数据目录，已完成产物仍可下载，未完成任务会继续轮询。
- 视频和可关水印的图片请求里 `parameters.watermark` 默认为 `false`，前端可以改成 `true`。
- 每种模态打开时，下拉框落在推荐模型上，参数随模型变化。
- Wan 2.7 Image Pro / Qwen Image 带参考图时分别写入 `reference_images` / `image_urls`。
- Wan 2.6 改图缺原图返回 400；有图时同步走 multimodal，`enable_interleave: false`，默认 `n: 1`。
- 图生视频缺首帧返回 400；有图时 `media` 含 `first_frame`，且不误带 `ratio`。
- 公开任务 JSON 不含 base64 `media`，只含 `mediaCount`。

## 修订（2026-10-28）

补齐参考图与改图能力。默认推荐模型不变；新增模型为可选。浏览器只验表单槽位，不实发收费的图/视频任务。
