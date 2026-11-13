/**
 * Submits a studio job and, for async DashScope tasks, polls until the
 * artifact can be downloaded. The HTTP request never waits for this.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { findModel } from "./studio-catalog.js";
import { resolveMediaFields } from "./dashscope-upload.js";

const CHAT_URL = "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions";
const TTS_URL = "https://dashscope.aliyuncs.com/api/v1/services/audio/tts/SpeechSynthesizer";
const TASK_URL = "https://dashscope.aliyuncs.com/api/v1/tasks";
const IMAGE_GEN_URL =
  "https://dashscope.aliyuncs.com/api/v1/services/aigc/image-generation/generation";
const MULTIMODAL_URL =
  "https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation";
const VIDEO_URL =
  "https://dashscope.aliyuncs.com/api/v1/services/aigc/video-generation/video-synthesis";

const LIMITS = {
  image: 20 * 1024 * 1024,
  video: 100 * 1024 * 1024,
  speech: 20 * 1024 * 1024,
};

export function normalizeAliyunUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (!url.hostname.endsWith(".aliyuncs.com") || url.hostname === "aliyuncs.com") return null;
    url.protocol = "https:";
    return url.href;
  } catch {
    return null;
  }
}

export function extractChatText(payload) {
  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map((part) => (typeof part?.text === "string" ? part.text : "")).join("");
  }
  return "";
}

export function extractImageUrls(output) {
  const urls = [];
  if (Array.isArray(output?.results)) {
    for (const item of output.results) {
      if (typeof item?.url === "string") urls.push(item.url);
    }
  }
  const content = output?.choices?.[0]?.message?.content;
  if (Array.isArray(content)) {
    for (const item of content) {
      if (typeof item?.image === "string") urls.push(item.image);
    }
  }
  return urls;
}

export function extractVideoUrl(output) {
  return output?.video_url || output?.results?.[0]?.url || "";
}

export function extractAudioUrl(output) {
  return output?.audio?.url || output?.audio_url || "";
}

function messageOf(error) {
  const raw = String(error?.message || "request failed");
  if (/aborted due to timeout|TimeoutError|The operation was aborted/i.test(raw)) {
    return "提交百炼超时。多张参考图已改为先上传再提交；请再试一次，或把单张压到更小。";
  }
  return raw.slice(0, 500);
}

function retryableError(message) {
  const error = new Error(message);
  error.retryable = true;
  return error;
}

function extOf(mime, fallback) {
  const type = (mime || "").toLowerCase();
  if (type.includes("png")) return "png";
  if (type.includes("jpeg") || type.includes("jpg")) return "jpg";
  if (type.includes("webp")) return "webp";
  if (type.includes("mp4")) return "mp4";
  if (type.includes("wav")) return "wav";
  if (type.includes("mpeg") || type.includes("mp3")) return "mp3";
  return fallback;
}

function assignIf(target, key, value) {
  if (value !== undefined && value !== null && value !== "") target[key] = value;
}

export function buildUpstream(model, prompt, params, media = {}) {
  if (model.api === "chat") {
    const messages = [];
    if (params.system) messages.push({ role: "system", content: params.system });
    messages.push({ role: "user", content: prompt });
    return {
      url: CHAT_URL,
      timeoutMs: model.timeoutMs,
      body: {
        model: model.id,
        messages,
        temperature: params.temperature,
        top_p: params.top_p,
        max_tokens: params.max_tokens,
        stream: false,
      },
    };
  }

  if (model.api === "speech") {
    const input = {
      text: prompt,
      voice: params.voice,
      format: params.format,
      sample_rate: Number(params.sample_rate),
    };
    assignIf(input, "rate", params.rate);
    assignIf(input, "pitch", params.pitch);
    assignIf(input, "volume", params.volume);
    return {
      url: TTS_URL,
      timeoutMs: model.timeoutMs,
      body: { model: model.id, input },
    };
  }

  if (model.api === "image-genedit" || model.api === "image-multimodal" || model.api === "image-edit") {
    const parameters = { size: params.size };
    assignIf(parameters, "n", params.n);
    assignIf(parameters, "seed", params.seed);
    assignIf(parameters, "negative_prompt", params.negative_prompt);
    if (typeof params.prompt_extend === "boolean") parameters.prompt_extend = params.prompt_extend;
    if (params.thinking_mode === true) parameters.thinking_mode = true;
    if (typeof params.watermark === "boolean") parameters.watermark = params.watermark;
    const content = [{ text: prompt }];
    if (model.api === "image-edit") {
      for (const url of media.images || []) content.push({ image: url });
      parameters.enable_interleave = false;
    }
    const input = { messages: [{ role: "user", content }] };
    if (model.api === "image-genedit" && media.images?.length) input.reference_images = media.images;
    if (model.api === "image-multimodal" && media.images?.length) input.image_urls = media.images;
    return {
      url: model.api === "image-genedit" ? IMAGE_GEN_URL : MULTIMODAL_URL,
      timeoutMs: model.timeoutMs,
      asyncTask: model.api === "image-genedit",
      body: { model: model.id, input, parameters },
    };
  }

  const input = { prompt };
  assignIf(input, "negative_prompt", params.negative_prompt);
  if (model.videoInput === "i2v-media") {
    input.media = [];
    if (media.images?.[0]) input.media.push({ type: "first_frame", url: media.images[0] });
    if (media.lastFrame?.[0]) input.media.push({ type: "last_frame", url: media.lastFrame[0] });
  } else if (model.videoInput === "r2v") {
    input.media = (media.images || []).map((url) => ({ type: "reference_image", url }));
  }
  const parameters = {};
  if (model.videoStyle === "size") parameters.size = params.size;
  else {
    parameters.resolution = params.resolution;
    if (params.ratio) parameters.ratio = params.ratio;
  }
  assignIf(parameters, "duration", params.duration);
  assignIf(parameters, "seed", params.seed);
  if (typeof params.prompt_extend === "boolean") parameters.prompt_extend = params.prompt_extend;
  if (typeof params.watermark === "boolean") parameters.watermark = params.watermark;
  return {
    url: VIDEO_URL,
    // Submit can include OSS resolve + multi-ref payloads; 30s was too tight.
    timeoutMs: 180_000,
    asyncTask: true,
    body: { model: model.id, input, parameters },
  };
}

export function createStudioRunner({
  store,
  env = process.env,
  fetchImpl = globalThis.fetch,
  now = () => Date.now(),
}) {
  const inflight = new Set();
  let pumping = false;
  let rerun = false;
  const idleWaiters = [];

  function apiKey() {
    return env.DASHSCOPE_API_KEY || "";
  }

  function authHeaders(extra = {}) {
    const headers = {
      Authorization: `Bearer ${apiKey()}`,
      "Content-Type": "application/json",
      ...extra,
    };
    if (env.DASHSCOPE_WORKSPACE_ID) {
      headers["X-DashScope-WorkSpace"] = env.DASHSCOPE_WORKSPACE_ID;
    }
    return headers;
  }

  function noteIdle() {
    if (inflight.size === 0 && !pumping) {
      const waiters = idleWaiters.splice(0);
      for (const resolve of waiters) resolve();
    }
  }

  function whenIdle() {
    if (inflight.size === 0 && !pumping) return Promise.resolve();
    return new Promise((resolve) => idleWaiters.push(resolve));
  }

  function eligible(job) {
    if (job.status === "queued") return true;
    if (job.status === "running" && job.phase === "poll" && (job.nextPollAt || 0) <= now()) {
      return true;
    }
    return false;
  }

  async function kick() {
    if (pumping) {
      rerun = true;
      return whenIdle();
    }
    pumping = true;
    try {
      do {
        rerun = false;
        const jobs = await store.list();
        for (const job of jobs) {
          if (inflight.has(job.id) || !eligible(job)) continue;
          inflight.add(job.id);
          void runJob(job).finally(() => {
            inflight.delete(job.id);
            noteIdle();
          });
        }
      } while (rerun);
    } finally {
      pumping = false;
      noteIdle();
    }
    return whenIdle();
  }

  async function runJob(snapshot) {
    const model = findModel(snapshot.kind, snapshot.model);
    if (!model) {
      await store.update(snapshot.id, {
        status: "failed",
        phase: "done",
        error: "模型已下线",
        media: null,
      });
      return;
    }
    try {
      if (snapshot.status === "queued") await submit(snapshot, model);
      else await poll(snapshot, model);
    } catch (error) {
      const current = await store.get(snapshot.id);
      if (!current || current.status === "succeeded" || current.status === "failed") return;
      const deadline = current.deadlineAt || 0;
      if (error.retryable && now() < deadline) {
        await store.update(snapshot.id, { detail: messageOf(error) });
        return;
      }
      await store.update(snapshot.id, {
        status: "failed",
        phase: "done",
        error: messageOf(error),
        detail: null,
        media: null,
      });
    }
  }

  async function submit(snapshot, model) {
    const job = await store.claim(
      snapshot.id,
      (item) => item.status === "queued",
      {
        status: "running",
        phase: "submit",
        deadlineAt: now() + model.timeoutMs,
        detail: null,
      },
    );
    if (!job) return;
    if (!apiKey()) throw new Error("DASHSCOPE_API_KEY is not configured");

    let media = job.media || {};
    let usedOss = false;
    if (model.api === "video" && (media.images?.length || media.lastFrame?.length)) {
      const resolved = await resolveMediaFields(
        { images: media.images || [], lastFrame: media.lastFrame || [] },
        { apiKey: apiKey(), modelId: model.id, fetchImpl, forceOss: true },
      );
      media = {
        images: resolved.fields.images,
        lastFrame: resolved.fields.lastFrame,
      };
      usedOss = resolved.usedOss;
    }
    const upstream = buildUpstream(model, job.prompt, job.params, media);
    const headers = authHeaders({
      ...(upstream.asyncTask ? { "X-DashScope-Async": "enable" } : {}),
      ...(usedOss ? { "X-DashScope-OssResourceResolve": "enable" } : {}),
    });
    let response;
    try {
      response = await fetchImpl(upstream.url, {
        method: "POST",
        headers,
        body: JSON.stringify(upstream.body),
        signal: AbortSignal.timeout(upstream.timeoutMs),
      });
    } catch (error) {
      if (/aborted due to timeout|TimeoutError|The operation was aborted/i.test(error?.message || "")) {
        throw new Error(messageOf(error));
      }
      throw error;
    }
    if (!response.ok) {
      const detail = (await response.text()).slice(0, 300);
      throw new Error(`DashScope HTTP ${response.status}: ${detail}`);
    }
    const payload = await response.json();
    if (model.api === "chat") {
      const text = extractChatText(payload).trim();
      if (!text) throw new Error("DashScope returned an empty reply");
      await store.update(job.id, { status: "succeeded", phase: "done", text, detail: null, media: null });
      return;
    }
    if (upstream.asyncTask) {
      const taskId = payload?.output?.task_id;
      if (!taskId) throw new Error("DashScope did not return a task_id");
      if (payload?.output?.task_status === "SUCCEEDED") {
        await finishFromOutput(job, model, payload.output);
        return;
      }
      if (payload?.output?.task_status === "FAILED") {
        throw new Error(payload?.output?.message || "Task failed");
      }
      await store.update(job.id, {
        phase: "poll",
        taskId,
        nextPollAt: now() + (model.pollMs || 5000),
        detail: null,
        media: null,
      });
      return;
    }
    await finishFromOutput(job, model, payload?.output);
  }

  async function poll(snapshot, model) {
    const job = await store.claim(
      snapshot.id,
      (item) => item.status === "running" && item.phase === "poll" && (item.nextPollAt || 0) <= now(),
      { nextPollAt: now() + (model.pollMs || 5000) },
    );
    if (!job) return;
    if (now() > (job.deadlineAt || 0)) {
      throw new Error(`生成超时（${Math.round(model.timeoutMs / 1000)} 秒）`);
    }
    if (job.artifactUrls?.length) {
      await saveArtifacts(job, model, job.artifactUrls);
      return;
    }
    let response;
    try {
      response = await fetchImpl(`${TASK_URL}/${job.taskId}`, {
        headers: authHeaders(),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (error) {
      error.retryable = true;
      throw error;
    }
    if (!response.ok) {
      const detail = (await response.text()).slice(0, 300);
      const error = new Error(`Task poll HTTP ${response.status}: ${detail}`);
      if (response.status >= 500 || response.status === 429) error.retryable = true;
      throw error;
    }
    const payload = await response.json();
    const status = payload?.output?.task_status;
    if (status === "SUCCEEDED") {
      await finishFromOutput(job, model, payload.output);
      return;
    }
    if (status === "FAILED" || status === "CANCELED") {
      const code = payload?.output?.code ? `[${payload.output.code}] ` : "";
      throw new Error(`${code}${payload?.output?.message || status}`);
    }
    await store.update(job.id, { detail: null });
  }

  async function finishFromOutput(job, model, output) {
    const urls = artifactUrls(model, output);
    if (!urls.length) throw new Error("DashScope returned no artifact URL");
    const saved = await store.update(job.id, { artifactUrls: urls });
    if (!saved) return;
    await saveArtifacts(saved, model, urls);
  }

  function artifactUrls(model, output) {
    if (model.kind === "video") {
      const url = extractVideoUrl(output);
      return url ? [url] : [];
    }
    if (model.kind === "speech") {
      const url = extractAudioUrl(output);
      return url ? [url] : [];
    }
    return extractImageUrls(output);
  }

  async function saveArtifacts(job, model, urls) {
    const fallback = model.kind === "video" ? "mp4" : model.kind === "speech" ? "wav" : "png";
    const files = [];
    for (let index = 0; index < Math.min(urls.length, 4); index += 1) {
      const downloaded = await download(urls[index], LIMITS[model.kind] || LIMITS.image);
      files.push(
        await store.saveFile(
          job.id,
          index,
          downloaded.buffer,
          extOf(downloaded.mime, fallback),
          downloaded.mime || fallbackMime(model, fallback),
        ),
      );
    }
    const updated = await store.update(job.id, {
      status: "succeeded",
      phase: "done",
      files,
      detail: null,
      media: null,
    });
    if (!updated) {
      await Promise.all(
        files.map((file) => fs.rm(path.join(store.filesDir, file.filename), { force: true })),
      );
    }
  }

  async function download(url, maxBytes) {
    const safe = normalizeAliyunUrl(url);
    if (!safe) throw new Error("DashScope returned an invalid artifact URL");
    let response;
    try {
      response = await fetchImpl(safe, {
        redirect: "error",
        signal: AbortSignal.timeout(120_000),
      });
    } catch (error) {
      throw retryableError(error?.message || "artifact download failed");
    }
    if (!response.ok) {
      throw retryableError(`Artifact download HTTP ${response.status}`);
    }
    const length = Number(response.headers.get("content-length"));
    if (Number.isFinite(length) && length > maxBytes) {
      throw new Error("Artifact exceeds size limit");
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    if (!buffer.length || buffer.length > maxBytes) {
      throw new Error("Artifact exceeds size limit");
    }
    const mime = (response.headers.get("content-type") || "").split(";")[0].trim();
    return { buffer, mime };
  }

  return { kick, whenIdle };
}

function fallbackMime(_model, ext) {
  if (ext === "mp4") return "video/mp4";
  if (ext === "wav") return "audio/wav";
  if (ext === "mp3") return "audio/mpeg";
  if (ext === "jpg") return "image/jpeg";
  return "image/png";
}
