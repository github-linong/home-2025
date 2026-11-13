/**
 * Curated Bailian models for the studio test page.
 * `recommended` is the default for that kind. Params are the only knobs the
 * HTTP API will forward. `media` slots accept reference or source images.
 */
import { parseDataUrl } from "./dashscope-upload.js";

export const KINDS = [
  { id: "text", label: "文本", placeholder: "让模型解释、改写或续写一段话" },
  { id: "image", label: "图片", placeholder: "描述画面，例如：一只橘猫戴着宇航头盔，漂浮在星空中" },
  { id: "video", label: "视频", placeholder: "描述镜头，例如：海边黄昏，慢镜头推向灯塔，电影感" },
  { id: "speech", label: "语音", placeholder: "输入要朗读的文字" },
];

const watermarkParam = {
  key: "watermark",
  label: "添加水印",
  type: "boolean",
  default: false,
  help: "关闭后请求显式携带 watermark: false，成片不带「AI生成」水印。",
};

const seedParam = {
  key: "seed",
  label: "随机种子",
  type: "number",
  integer: true,
  optional: true,
  min: 0,
  max: 2147483647,
  help: "留空则每次随机。相同种子只能提高复现概率。",
};

const negativeParam = {
  key: "negative_prompt",
  label: "反向提示词",
  type: "text",
  optional: true,
  maxLength: 500,
  help: "不希望出现的内容。",
};

function selectParam(key, label, options, fallback) {
  return {
    key,
    label,
    type: "select",
    default: fallback,
    options: options.map((value) => ({ value, label: value })),
  };
}

const MAX_IMAGE_BYTES = 6 * 1024 * 1024;
const IMAGE_MIMES = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp", "image/bmp"]);

function imageSlot({ key = "images", label, min = 0, max = 4, help, requiredMessage }) {
  return { key, label, accept: "image", min, max, help, requiredMessage };
}

export const MODELS = [
  {
    id: "qwen-max",
    kind: "text",
    api: "chat",
    label: "Qwen Max",
    recommended: true,
    blurb: "文本质量最好，适合正式回答和长文。",
    promptMax: 8000,
    timeoutMs: 120_000,
    params: [
      { key: "system", label: "系统提示", type: "text", optional: true, maxLength: 2000 },
      { key: "temperature", label: "温度", type: "number", min: 0, max: 2, step: 0.1, default: 0.7 },
      { key: "top_p", label: "Top P", type: "number", min: 0, max: 1, step: 0.05, default: 0.8 },
      { key: "max_tokens", label: "最大输出", type: "number", integer: true, min: 16, max: 8192, step: 16, default: 1024 },
    ],
  },
  {
    id: "qwen-plus",
    kind: "text",
    api: "chat",
    label: "Qwen Plus",
    blurb: "质量与速度折中。",
    promptMax: 8000,
    timeoutMs: 120_000,
    params: [
      { key: "system", label: "系统提示", type: "text", optional: true, maxLength: 2000 },
      { key: "temperature", label: "温度", type: "number", min: 0, max: 2, step: 0.1, default: 0.7 },
      { key: "top_p", label: "Top P", type: "number", min: 0, max: 1, step: 0.05, default: 0.8 },
      { key: "max_tokens", label: "最大输出", type: "number", integer: true, min: 16, max: 8192, step: 16, default: 1024 },
    ],
  },
  {
    id: "qwen-flash",
    kind: "text",
    api: "chat",
    label: "Qwen Flash",
    blurb: "最快、最便宜，适合冒烟。",
    promptMax: 8000,
    timeoutMs: 120_000,
    params: [
      { key: "system", label: "系统提示", type: "text", optional: true, maxLength: 2000 },
      { key: "temperature", label: "温度", type: "number", min: 0, max: 2, step: 0.1, default: 0.7 },
      { key: "top_p", label: "Top P", type: "number", min: 0, max: 1, step: 0.05, default: 0.8 },
      { key: "max_tokens", label: "最大输出", type: "number", integer: true, min: 16, max: 8192, step: 16, default: 256 },
    ],
  },
  {
    id: "wan2.7-image-pro",
    kind: "image",
    api: "image-genedit",
    label: "Wan 2.7 Image Pro",
    recommended: true,
    blurb: "图片质量最好。不传图是文生图，传图后按参考图生成或改图。",
    promptMax: 2000,
    timeoutMs: 8 * 60_000,
    pollMs: 3000,
    media: [
      imageSlot({
        label: "参考图",
        max: 4,
        help: "可选，最多 4 张。传入后作为参考或改图原图。",
      }),
    ],
    params: [
      selectParam("size", "分辨率", ["1024*1024", "2048*2048", "4096*4096"], "1024*1024"),
      { key: "n", label: "张数", type: "number", integer: true, min: 1, max: 4, step: 1, default: 1 },
      seedParam,
      negativeParam,
      { key: "thinking_mode", label: "思考模式", type: "boolean", default: false, help: "复杂指令更稳，也更慢。" },
      watermarkParam,
    ],
  },
  {
    id: "qwen-image-2.0",
    kind: "image",
    api: "image-multimodal",
    label: "Qwen Image 2.0",
    blurb: "文字渲染和改图更稳。传图后按原图编辑，不传图则直接生成。",
    promptMax: 2000,
    timeoutMs: 180_000,
    media: [
      imageSlot({
        label: "参考图",
        max: 4,
        help: "可选，最多 4 张。适合改字、改局部或按风格重绘。",
      }),
    ],
    params: [
      selectParam("size", "分辨率", ["1024*1024", "720*1280", "1280*720", "2048*2048"], "1024*1024"),
      { key: "n", label: "张数", type: "number", integer: true, min: 1, max: 4, step: 1, default: 1 },
      seedParam,
      negativeParam,
      watermarkParam,
    ],
  },
  {
    id: "z-image-turbo",
    kind: "image",
    api: "image-multimodal",
    label: "Z-Image Turbo",
    blurb: "出图快，只做文生图，不接收参考图，也没有水印参数。",
    promptMax: 2000,
    timeoutMs: 180_000,
    params: [
      selectParam("size", "分辨率", ["1024*1024", "720*1280", "1280*720", "2048*2048"], "1024*1024"),
      seedParam,
      negativeParam,
      { key: "prompt_extend", label: "智能扩写", type: "boolean", default: true },
    ],
  },
  {
    id: "wan2.6-image",
    kind: "image",
    api: "image-edit",
    label: "Wan 2.6 改图",
    blurb: "专门做图像编辑。必须上传 1 到 4 张原图，再用文字说明要改什么。",
    promptMax: 2000,
    timeoutMs: 180_000,
    media: [
      imageSlot({
        label: "原图",
        min: 1,
        max: 4,
        help: "至少 1 张，最多 4 张。按上传顺序交给模型。",
        requiredMessage: "改图至少需要一张原图",
      }),
    ],
    params: [
      selectParam("size", "分辨率", ["1024*1024", "1280*1280", "720*1280", "1280*720"], "1024*1024"),
      { key: "n", label: "张数", type: "number", integer: true, min: 1, max: 4, step: 1, default: 1 },
      negativeParam,
      watermarkParam,
    ],
  },
  {
    id: "wan2.7-t2v",
    kind: "video",
    api: "video",
    label: "Wan 2.7",
    recommended: true,
    blurb: "文生视频质量最好，支持声音、时长和水印开关。",
    promptMax: 2000,
    // DashScope often finishes around 15–16 min for vertical/longer clips; keep margin.
    timeoutMs: 30 * 60_000,
    pollMs: 8000,
    videoStyle: "resolution",
    params: [
      selectParam("resolution", "分辨率", ["720P", "1080P"], "720P"),
      selectParam("ratio", "宽高比", ["16:9", "9:16", "1:1", "4:3", "3:4"], "16:9"),
      { key: "duration", label: "时长（秒）", type: "number", integer: true, min: 2, max: 15, step: 1, default: 5 },
      seedParam,
      negativeParam,
      { key: "prompt_extend", label: "智能扩写", type: "boolean", default: true },
      watermarkParam,
    ],
  },
  {
    id: "happyhorse-1.1-t2v",
    kind: "video",
    api: "video",
    label: "HappyHorse 1.1",
    blurb: "另一条文生视频线，画幅比例更多。",
    promptMax: 2000,
    timeoutMs: 30 * 60_000,
    pollMs: 8000,
    videoStyle: "resolution",
    params: [
      selectParam("resolution", "分辨率", ["480P", "720P", "1080P"], "720P"),
      selectParam("ratio", "宽高比", ["16:9", "9:16", "1:1", "4:3", "3:4", "4:5", "5:4"], "16:9"),
      { key: "duration", label: "时长（秒）", type: "number", integer: true, min: 3, max: 15, step: 1, default: 5 },
      seedParam,
      negativeParam,
      watermarkParam,
    ],
  },
  {
    id: "wan2.6-t2v",
    kind: "video",
    api: "video",
    label: "Wan 2.6",
    blurb: "用具体像素尺寸而不是分辨率档位。",
    promptMax: 2000,
    timeoutMs: 30 * 60_000,
    pollMs: 8000,
    videoStyle: "size",
    params: [
      selectParam("size", "尺寸", ["1280*720", "720*1280", "960*960"], "1280*720"),
      { key: "duration", label: "时长（秒）", type: "number", integer: true, min: 2, max: 15, step: 1, default: 5 },
      seedParam,
      negativeParam,
      watermarkParam,
    ],
  },
  {
    id: "wan2.7-i2v",
    kind: "video",
    api: "video",
    label: "Wan 2.7 图生视频",
    blurb: "用一张首帧图生成视频，可选尾帧。图生视频里质量最好。",
    promptMax: 2000,
    timeoutMs: 30 * 60_000,
    pollMs: 8000,
    videoStyle: "resolution",
    videoInput: "i2v-media",
    media: [
      imageSlot({
        label: "首帧",
        min: 1,
        max: 1,
        help: "必填。视频从这张图开始。",
        requiredMessage: "图生视频需要上传首帧参考图",
      }),
      imageSlot({
        key: "lastFrame",
        label: "尾帧",
        max: 1,
        help: "可选。视频结束时贴近这张图。",
      }),
    ],
    params: [
      selectParam("resolution", "分辨率", ["720P", "1080P"], "720P"),
      { key: "duration", label: "时长（秒）", type: "number", integer: true, min: 2, max: 15, step: 1, default: 5 },
      seedParam,
      negativeParam,
      { key: "prompt_extend", label: "智能扩写", type: "boolean", default: true },
      watermarkParam,
    ],
  },
  {
    id: "happyhorse-1.1-i2v",
    kind: "video",
    api: "video",
    label: "HappyHorse 1.1 图生视频",
    blurb: "另一条图生视频线，用一张首帧图驱动。",
    promptMax: 2000,
    timeoutMs: 30 * 60_000,
    pollMs: 8000,
    videoStyle: "resolution",
    videoInput: "i2v-media",
    media: [
      imageSlot({
        label: "首帧",
        min: 1,
        max: 1,
        help: "必填。视频从这张图开始。",
        requiredMessage: "图生视频需要上传首帧参考图",
      }),
    ],
    params: [
      selectParam("resolution", "分辨率", ["480P", "720P", "1080P"], "720P"),
      { key: "duration", label: "时长（秒）", type: "number", integer: true, min: 3, max: 15, step: 1, default: 5 },
      seedParam,
      negativeParam,
      watermarkParam,
    ],
  },
  {
    id: "wan2.7-r2v-2026-06-12",
    kind: "video",
    api: "video",
    label: "Wan 2.7 参考生视频",
    blurb: "多参考图保持主体。上传顺序即图1/图2；提示词可写「图1」或用 @ 插入。每人三视图请先拼成一张。",
    promptMax: 5000,
    timeoutMs: 30 * 60_000,
    pollMs: 8000,
    videoStyle: "resolution",
    videoInput: "r2v",
    refMention: true,
    media: [
      imageSlot({
        label: "参考图",
        min: 1,
        max: 5,
        help: "至少 1 张，最多 5 张。单图尽量一个主体；上传后预览会标图1、图2，提示词里 @ 可选。",
        requiredMessage: "参考生视频至少需要一张参考图",
      }),
    ],
    params: [
      selectParam("resolution", "分辨率", ["720P", "1080P"], "720P"),
      selectParam("ratio", "宽高比", ["16:9", "9:16", "1:1", "4:3", "3:4"], "16:9"),
      { key: "duration", label: "时长（秒）", type: "number", integer: true, min: 2, max: 15, step: 1, default: 5 },
      seedParam,
      negativeParam,
      { key: "prompt_extend", label: "智能扩写", type: "boolean", default: true },
      watermarkParam,
    ],
  },
  {
    id: "cosyvoice-v3-plus",
    kind: "speech",
    api: "speech",
    label: "CosyVoice v3 Plus",
    recommended: true,
    blurb: "语音质量最好。这个接口没有水印参数。",
    promptMax: 1500,
    timeoutMs: 120_000,
    params: [
      {
        key: "voice",
        label: "音色",
        type: "select",
        default: "longanhuan",
        options: [
          { value: "longanhuan", label: "龙安欢 · 女声" },
          { value: "longanyang", label: "龙安洋 · 男声" },
          { value: "longxiaochun", label: "龙小淳" },
          { value: "longyue", label: "龙悦" },
        ],
      },
      {
        key: "format",
        label: "格式",
        type: "select",
        default: "wav",
        options: [
          { value: "wav", label: "wav" },
          { value: "mp3", label: "mp3" },
        ],
      },
      {
        key: "sample_rate",
        label: "采样率",
        type: "select",
        default: "24000",
        options: [
          { value: "16000", label: "16000" },
          { value: "22050", label: "22050" },
          { value: "24000", label: "24000" },
          { value: "44100", label: "44100" },
        ],
      },
      { key: "rate", label: "语速", type: "number", min: 0.5, max: 2, step: 0.1, default: 1 },
      { key: "pitch", label: "音高", type: "number", min: 0.5, max: 2, step: 0.1, default: 1 },
      { key: "volume", label: "音量", type: "number", integer: true, min: 0, max: 100, step: 1, default: 50 },
    ],
  },
  {
    id: "cosyvoice-v3-flash",
    kind: "speech",
    api: "speech",
    label: "CosyVoice v3 Flash",
    blurb: "合成更快，音色与 Plus 相同。",
    promptMax: 1500,
    timeoutMs: 120_000,
    params: [
      {
        key: "voice",
        label: "音色",
        type: "select",
        default: "longanhuan",
        options: [
          { value: "longanhuan", label: "龙安欢 · 女声" },
          { value: "longanyang", label: "龙安洋 · 男声" },
          { value: "longxiaochun", label: "龙小淳" },
          { value: "longyue", label: "龙悦" },
        ],
      },
      {
        key: "format",
        label: "格式",
        type: "select",
        default: "wav",
        options: [
          { value: "wav", label: "wav" },
          { value: "mp3", label: "mp3" },
        ],
      },
      {
        key: "sample_rate",
        label: "采样率",
        type: "select",
        default: "24000",
        options: [
          { value: "16000", label: "16000" },
          { value: "22050", label: "22050" },
          { value: "24000", label: "24000" },
          { value: "44100", label: "44100" },
        ],
      },
      { key: "rate", label: "语速", type: "number", min: 0.5, max: 2, step: 0.1, default: 1 },
      { key: "pitch", label: "音高", type: "number", min: 0.5, max: 2, step: 0.1, default: 1 },
      { key: "volume", label: "音量", type: "number", integer: true, min: 0, max: 100, step: 1, default: 50 },
    ],
  },
];

export function modelsByKind(kind) {
  return MODELS.filter((model) => model.kind === kind);
}

export function recommendedModel(kind) {
  const list = modelsByKind(kind);
  return list.find((model) => model.recommended) || list[0] || null;
}

export function findModel(kind, id) {
  return MODELS.find((model) => model.kind === kind && model.id === id) || null;
}

export function publicCatalog() {
  return { kinds: KINDS, models: MODELS };
}

/**
 * Keep only declared params. Missing required params fall back to defaults.
 * Returns `{ error, message }` or `{ model, prompt, params }`.
 */
export function sanitizeJobInput(kind, modelId, prompt, rawParams) {
  const model = findModel(kind, modelId) || (modelId ? null : recommendedModel(kind));
  if (!model || model.kind !== kind) {
    return { error: "unknown_model", message: "未知模型" };
  }
  const text = typeof prompt === "string" ? prompt.trim() : "";
  if (!text || text.length > model.promptMax) {
    return {
      error: "invalid_prompt",
      message: `内容需要 1-${model.promptMax} 个字符`,
    };
  }
  const raw = rawParams && typeof rawParams === "object" ? rawParams : {};
  const params = {};
  for (const spec of model.params) {
    const value = raw[spec.key];
    if (value == null || value === "") {
      if (spec.optional) continue;
      if (spec.default !== undefined) params[spec.key] = spec.default;
      continue;
    }
    if (spec.type === "boolean") {
      if (typeof value === "boolean") params[spec.key] = value;
      else if (spec.default !== undefined) params[spec.key] = spec.default;
      continue;
    }
    if (spec.type === "number") {
      const n = typeof value === "number" ? value : Number(value);
      if (!Number.isFinite(n)) continue;
      let next = n;
      if (spec.min != null) next = Math.max(spec.min, next);
      if (spec.max != null) next = Math.min(spec.max, next);
      if (spec.integer) next = Math.round(next);
      params[spec.key] = next;
      continue;
    }
    if (spec.type === "select") {
      const chosen = String(value);
      const ok = spec.options.some((option) => option.value === chosen);
      params[spec.key] = ok ? chosen : spec.default;
      continue;
    }
    if (spec.type === "text") {
      const trimmed = String(value).trim().slice(0, spec.maxLength || 500);
      if (trimmed) params[spec.key] = trimmed;
    }
  }
  const promptOut = model.refMention ? expandRefMentions(text) : text;
  return { model, prompt: promptOut, params };
}

/**
 * Expand client sugar like `@1` / `@图1` / `@Image 1` into DashScope `图N`.
 * Already-correct `图N` text is left untouched.
 */
export function expandRefMentions(prompt) {
  if (typeof prompt !== "string" || !prompt) return prompt;
  return prompt.replace(
    /@(?:图|Image\s*)?(\d+)/gi,
    (_match, num) => `图${Number(num)}`,
  );
}

/**
 * Accept only image data URLs or http(s) URLs, and enforce each slot's count.
 * Returns `{ error, message }` or `{ media, mediaCount }`.
 */
export function sanitizeMedia(model, rawMedia) {
  const slots = model.media || [];
  const raw = rawMedia && typeof rawMedia === "object" ? rawMedia : {};
  const media = {};
  const mediaCount = {};
  for (const slot of slots) {
    const values = Array.isArray(raw[slot.key]) ? raw[slot.key] : [];
    const clean = [];
    for (const value of values) {
      if (typeof value !== "string" || clean.length >= slot.max) continue;
      if (value.startsWith("data:image/")) {
        const parsed = parseDataUrl(value);
        if (!parsed || !IMAGE_MIMES.has(parsed.mime)) {
          return { error: "invalid_media", message: `${slot.label}必须是 JPG、PNG、WebP 或 BMP` };
        }
        if (parsed.buffer.length > MAX_IMAGE_BYTES) {
          return { error: "invalid_media", message: `${slot.label}单张不能超过 6MB` };
        }
        clean.push(value);
        continue;
      }
      if (value.startsWith("https://") || value.startsWith("http://")) {
        clean.push(value);
      }
    }
    if (clean.length < slot.min) {
      return {
        error: "invalid_media",
        message: slot.requiredMessage || `${slot.label}至少需要 ${slot.min} 张`,
      };
    }
    mediaCount[slot.key] = clean.length;
    if (clean.length) media[slot.key] = clean;
  }
  return { media, mediaCount };
}
