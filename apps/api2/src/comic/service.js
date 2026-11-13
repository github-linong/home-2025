/**
 * Comic pipeline: human gates + enqueue Bailian jobs into an isolated job store.
 */
import path from "node:path";
import { randomUUID } from "node:crypto";
import { sanitizeJobInput, sanitizeMedia } from "../demo/studio-catalog.js";
import { createStudioStore } from "../demo/studio-store.js";
import { createStudioRunner } from "../demo/studio-runner.js";
import {
  DEFAULT_MODELS,
  STAGES,
  canApprove,
  canGenerate,
  isoNow,
  coerceText,
  parseCastPayload,
  parseScriptPayload,
  parseShotsPayload,
  readinessForApprove,
  stagesAfterApprove,
  stagesAfterReject,
} from "./schema.js";
import {
  castSystemPrompt,
  castUserPrompt,
  clipPrompt,
  framePrompt,
  scriptSystemPrompt,
  scriptUserPrompt,
  shotsSystemPrompt,
  shotsUserPrompt,
} from "./prompts.js";
import {
  assembleVerticalMp4,
  extractVideoLastFrame,
  tinyMp4Fixture,
  whichFfmpeg,
} from "./export.js";
import {
  REFINE_PRESETS,
  buildRefineUserPrompt,
  canRefineStage,
  canonicalForStage,
  emptyThread,
  formatPatchPreview,
  mergePatch,
  parseRefineProposal,
  refineSystemPrompt,
  resolveRefineMessage,
} from "./refine.js";

function currentScriptBody(script) {
  const rev = (script?.revisions || []).find((r) => r.id === script.currentRevisionId);
  return rev?.body || "";
}

function currentRevision(doc) {
  return (doc?.revisions || []).find((r) => r.id === doc.currentRevisionId) || null;
}

function orderedShots(bundle) {
  return [...(bundle.shots?.shots || [])].sort((a, b) => a.order - b.order);
}

function nextShotAfter(bundle, shotId) {
  const list = orderedShots(bundle);
  const idx = list.findIndex((s) => s.id === shotId);
  return idx >= 0 ? list[idx + 1] || null : null;
}

function prevShotBefore(bundle, shotId) {
  const list = orderedShots(bundle);
  const idx = list.findIndex((s) => s.id === shotId);
  return idx > 0 ? list[idx - 1] : null;
}

export function createComicService({
  store,
  env = process.env,
  fetchImpl = globalThis.fetch,
  now = () => Date.now(),
  ffmpegPath = "ffmpeg",
  allowFixtureExport = false,
  extractFrameImpl = null,
} = {}) {
  const jobsDir = path.join(store.rootDir, "_jobs");
  const jobStore = createStudioStore(jobsDir);
  const runner = createStudioRunner({ store: jobStore, env, fetchImpl, now });
  async function enqueueJob({
    projectId,
    stage,
    kind,
    modelId,
    prompt,
    params = {},
    media,
    source = {},
  }) {
    const sanitized = sanitizeJobInput(kind, modelId, prompt, params);
    if (sanitized.error) return sanitized;
    const mediaResult = sanitizeMedia(sanitized.model, media);
    if (mediaResult.error) return mediaResult;
    const nowIso = new Date().toISOString();
    const job = await jobStore.create({
      id: randomUUID(),
      kind: sanitized.model.kind,
      model: sanitized.model.id,
      label: sanitized.model.label,
      prompt: sanitized.prompt,
      params: sanitized.params,
      media: mediaResult.media,
      mediaCount: mediaResult.mediaCount,
      status: "queued",
      phase: "queue",
      error: null,
      detail: null,
      text: null,
      files: [],
      taskId: null,
      artifactUrls: [],
      nextPollAt: 0,
      deadlineAt: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
      comic: { projectId, stage, ...source },
    });
    return { job };
  }

  async function materializeJobAssets(job) {
    const meta = job.comic;
    if (!meta?.projectId) return;
    if (job.status !== "succeeded") return;
    if (job._comicMaterialized) return;

    const projectId = meta.projectId;
    const stage = meta.stage;

    if (job.kind === "text" && job.text) {
      if (meta.action === "refine") {
        await applyRefineJobResult(projectId, stage, job);
      } else {
        await applyTextResult(projectId, stage, job);
      }
      await jobStore.update(job.id, { _comicMaterialized: true });
      await refreshStageAfterJobs(projectId, stage);
      return;
    }

    if (!job.files?.length) return;

    for (let i = 0; i < job.files.length; i += 1) {
      const file = job.files[i];
      const src = path.join(jobStore.filesDir, file.filename);
      const assetId = randomUUID();
      const ext = path.extname(file.filename) || "";
      const destName = `${assetId}${ext}`;
      await store.copyJobFileIntoProject(projectId, src, destName);

      let kind = "frame";
      if (stage === "cast") kind = "ref";
      else if (stage === "clips") kind = "clip";
      else if (stage === "voice") kind = "voice";
      else if (stage === "edit") kind = "export";
      else if (stage === "frames") kind = "frame";

      await store.appendAsset(projectId, {
        id: assetId,
        kind,
        shotId: meta.shotId || null,
        characterId: meta.characterId || null,
        lineId: meta.lineId || null,
        path: destName,
        mime: file.mime,
        bytes: file.bytes,
        promptSnapshot: job.prompt,
        paramsSnapshot: job.params,
        jobId: job.id,
        generation: meta.generation || 1,
      });

      if (meta.autoSelect) {
        await autoSelectAsset(projectId, stage, meta, assetId);
      }

      if (kind === "clip" && meta.shotId) {
        await bridgeClipToNextShot(projectId, meta.shotId, assetId, destName);
      }
    }

    await jobStore.update(job.id, { _comicMaterialized: true });
    await refreshStageAfterJobs(projectId, stage);
  }

  /**
   * After a clip is saved: extract its last frame and attach it as the next
   * shot's starting keyframe (append-only). This links 上一镜末帧 → 下一镜首帧.
   */
  async function bridgeClipToNextShot(projectId, shotId, clipAssetId, clipFilename) {
    const bundle = await store.getProject(projectId);
    if (!bundle) return;
    const next = nextShotAfter(bundle, shotId);
    if (!next) return;

    const videoAbs = path.join(bundle.paths.files, clipFilename);
    const bridgeId = randomUUID();
    const bridgeName = `${bridgeId}.png`;
    const bridgeAbs = path.join(bundle.paths.files, bridgeName);

    try {
      if (extractFrameImpl) {
        const extracted = await extractFrameImpl(videoAbs, bridgeAbs);
        await store.writeFile(projectId, bridgeName, extracted.buffer);
      } else {
        const ffmpeg = await whichFfmpeg(ffmpegPath);
        if (!ffmpeg) return;
        await extractVideoLastFrame(videoAbs, bridgeAbs, { ffmpeg });
      }
    } catch (error) {
      console.warn("[comic] continuity frame extract failed:", error?.message || error);
      return;
    }

    let bytes = 0;
    try {
      const buf = await store.readFile(projectId, bridgeName);
      bytes = buf?.length || 0;
    } catch {
      bytes = 0;
    }

    await store.appendAsset(projectId, {
      id: bridgeId,
      kind: "frame",
      role: "continuity",
      shotId: next.id,
      fromShotId: shotId,
      fromClipId: clipAssetId,
      path: bridgeName,
      mime: "image/png",
      bytes,
      promptSnapshot: `continuity from shot ${shotId} last frame`,
      paramsSnapshot: { bridge: true },
      jobId: null,
      generation: Date.now(),
    });

    const fresh = await store.getProject(projectId);
    const shots = (fresh.shots.shots || []).map((s) =>
      s.id === next.id ? { ...s, selectedFrameId: bridgeId } : s,
    );
    await store.saveShots(projectId, { ...fresh.shots, shots });
  }

  async function readAssetDataUrl(projectId, bundle, assetId) {
    const asset = bundle.assets.find((a) => a.id === assetId);
    if (!asset) return null;
    const buffer = await store.readFile(projectId, asset.path);
    if (!buffer) return null;
    return {
      asset,
      dataUrl: `data:${asset.mime || "image/png"};base64,${buffer.toString("base64")}`,
    };
  }

  /**
   * Explicitly extract previous clip's last frame into this shot and select it.
   * UI calls this so continuity is a user action, not only a hint.
   */
  async function pullContinuityFromPrev(projectId, shotId) {
    const bundle = await store.getProject(projectId);
    if (!bundle) return { error: "not_found", message: "project not found" };
    const shot = (bundle.shots.shots || []).find((s) => s.id === shotId);
    if (!shot) return { error: "shot_not_found", message: "shot not found" };
    const prev = prevShotBefore(bundle, shotId);
    if (!prev) {
      return { error: "no_prev_shot", message: "first shot has no previous clip to bridge" };
    }
    if (!prev.selectedClipId) {
      return {
        error: "prev_clip_missing",
        message: `请先为镜头 ${prev.order} 生成并选用视频，再提取末帧`,
        prevShotId: prev.id,
      };
    }

    // Force a fresh extract from the currently selected prev clip.
    const clip = bundle.assets.find((a) => a.id === prev.selectedClipId);
    if (!clip) return { error: "missing_asset", message: "previous clip asset missing" };
    const videoAbs = path.join(bundle.paths.files, clip.path);
    const bridgeId = randomUUID();
    const bridgeName = `${bridgeId}.png`;
    const bridgeAbs = path.join(bundle.paths.files, bridgeName);
    try {
      if (extractFrameImpl) {
        const extracted = await extractFrameImpl(videoAbs, bridgeAbs);
        await store.writeFile(projectId, bridgeName, extracted.buffer);
      } else {
        const ffmpeg = await whichFfmpeg(ffmpegPath);
        if (!ffmpeg) {
          return { error: "ffmpeg_missing", message: "ffmpeg is not available to extract last frame" };
        }
        await extractVideoLastFrame(videoAbs, bridgeAbs, { ffmpeg });
      }
    } catch (error) {
      return {
        error: "extract_failed",
        message: `提取末帧失败：${String(error?.message || error).slice(0, 240)}`,
      };
    }

    const buf = await store.readFile(projectId, bridgeName);
    if (!buf?.length) {
      return { error: "extract_failed", message: "提取末帧失败：未生成图片文件，请重试" };
    }
    await store.appendAsset(projectId, {
      id: bridgeId,
      kind: "frame",
      role: "continuity",
      shotId,
      fromShotId: prev.id,
      fromClipId: prev.selectedClipId,
      path: bridgeName,
      mime: "image/png",
      bytes: buf.length,
      promptSnapshot: `continuity from shot ${prev.id} last frame (manual pull)`,
      paramsSnapshot: { bridge: true, manual: true },
      generation: Date.now(),
    });

    const fresh = await store.getProject(projectId);
    const shots = (fresh.shots.shots || []).map((s) =>
      s.id === shotId ? { ...s, selectedFrameId: bridgeId } : s,
    );
    await store.saveShots(projectId, { ...fresh.shots, shots });
    const updated = await store.getProject(projectId);
    const asset = updated.assets.find((a) => a.id === bridgeId);
    return { ok: true, asset, shots: updated.shots, prevShotId: prev.id };
  }

  async function continuityFrameDataUrl(projectId, bundle, shot) {
    const prev = prevShotBefore(bundle, shot.id);
    if (!prev?.selectedClipId) return null;
    // Prefer an existing continuity asset derived from that clip.
    const existing = [...bundle.assets]
      .reverse()
      .find(
        (a) =>
          a.kind === "frame" &&
          a.role === "continuity" &&
          a.shotId === shot.id &&
          a.fromClipId === prev.selectedClipId,
      );
    if (existing) return readAssetDataUrl(projectId, bundle, existing.id);

    const clip = bundle.assets.find((a) => a.id === prev.selectedClipId);
    if (!clip) return null;
    const videoAbs = path.join(bundle.paths.files, clip.path);
    const tmpId = randomUUID();
    const tmpName = `${tmpId}.png`;
    const tmpAbs = path.join(bundle.paths.files, tmpName);
    try {
      if (extractFrameImpl) {
        const extracted = await extractFrameImpl(videoAbs, tmpAbs);
        await store.writeFile(projectId, tmpName, extracted.buffer);
      } else {
        const ffmpeg = await whichFfmpeg(ffmpegPath);
        if (!ffmpeg) return null;
        await extractVideoLastFrame(videoAbs, tmpAbs, { ffmpeg });
      }
      await store.appendAsset(projectId, {
        id: tmpId,
        kind: "frame",
        role: "continuity",
        shotId: shot.id,
        fromShotId: prev.id,
        fromClipId: prev.selectedClipId,
        path: tmpName,
        mime: "image/png",
        promptSnapshot: `continuity from shot ${prev.id}`,
        paramsSnapshot: { bridge: true },
        generation: Date.now(),
      });
      const fresh = await store.getProject(projectId);
      return readAssetDataUrl(projectId, fresh, tmpId);
    } catch (error) {
      console.warn("[comic] on-demand continuity extract failed:", error?.message || error);
      return null;
    }
  }

  async function autoSelectAsset(projectId, stage, meta, assetId) {
    const bundle = await store.getProject(projectId);
    if (!bundle) return;
    if (stage === "cast" && meta.characterId) {
      // Newest 定妆 becomes the sole selected identity sheet (avoids stale multi-ref drift).
      const characters = (bundle.cast.characters || []).map((c) => {
        if (c.id !== meta.characterId) return c;
        return { ...c, selectedRefIds: [assetId] };
      });
      await store.saveCast(projectId, { ...bundle.cast, characters });
      return;
    }
    if (stage === "frames" && meta.shotId) {
      const shots = (bundle.shots.shots || []).map((s) =>
        s.id === meta.shotId ? { ...s, selectedFrameId: assetId } : s,
      );
      await store.saveShots(projectId, { ...bundle.shots, shots });
      return;
    }
    if (stage === "clips" && meta.shotId) {
      const shots = (bundle.shots.shots || []).map((s) =>
        s.id === meta.shotId ? { ...s, selectedClipId: assetId } : s,
      );
      await store.saveShots(projectId, { ...bundle.shots, shots });
      return;
    }
    if (stage === "voice" && meta.shotId) {
      const shots = (bundle.shots.shots || []).map((s) => {
        if (s.id !== meta.shotId) return s;
        const selectedVoiceIds = [...new Set([...(s.selectedVoiceIds || []), assetId])];
        return { ...s, selectedVoiceIds };
      });
      await store.saveShots(projectId, { ...bundle.shots, shots });
    }
  }

  async function applyTextResult(projectId, stage, job) {
    const bundle = await store.getProject(projectId);
    if (!bundle) return;
    const revId = randomUUID();
    const createdAt = isoNow();

    if (stage === "script") {
      const parsed = parseScriptPayload(job.text);
      if (parsed.error) return;
      const revision = {
        id: revId,
        createdAt,
        source: "ai",
        jobId: job.id,
        title: parsed.title,
        body: parsed.body,
        beats: parsed.beats,
      };
      const script = {
        currentRevisionId: revId,
        revisions: [...(bundle.script.revisions || []), revision],
      };
      await store.saveScript(projectId, script);
      return;
    }

    if (stage === "cast") {
      const characters = parseCastPayload(job.text);
      const revision = {
        id: revId,
        createdAt,
        source: "ai",
        jobId: job.id,
        characters,
      };
      const cast = {
        characters,
        currentRevisionId: revId,
        revisions: [...(bundle.cast.revisions || []), revision],
      };
      await store.saveCast(projectId, cast);
      return;
    }

    if (stage === "shots") {
      const shots = parseShotsPayload(job.text, bundle.project.targetSeconds);
      const revision = {
        id: revId,
        createdAt,
        source: "ai",
        jobId: job.id,
        shots,
      };
      const shotsDoc = {
        shots,
        currentRevisionId: revId,
        revisions: [...(bundle.shots.revisions || []), revision],
      };
      await store.saveShots(projectId, shotsDoc);
      await store.saveTimeline(projectId, {
        shotIds: shots.map((s) => s.id),
        exportAssetIds: bundle.timeline.exportAssetIds || [],
      });
    }
  }

  async function refreshStageAfterJobs(projectId, stage) {
    const jobs = await jobStore.list();
    const related = jobs.filter(
      (j) => j.comic?.projectId === projectId && j.comic?.stage === stage,
    );
    const active = related.filter((j) => j.status === "queued" || j.status === "running");
    if (active.length) return;
    const bundle = await store.getProject(projectId);
    if (!bundle) return;
    const status = bundle.project.stages[stage]?.status;
    if (status === "running") {
      await store.updateProject(projectId, {
        stages: {
          ...bundle.project.stages,
          [stage]: {
            ...bundle.project.stages[stage],
            status: "reviewing",
            approvedAt: null,
          },
        },
      });
    }
  }

  async function syncCompletedJobs() {
    const jobs = await jobStore.list();
    for (const job of jobs) {
      if (job.status === "succeeded" && job.comic?.projectId && !job._comicMaterialized) {
        await materializeJobAssets(job);
      }
      if (job.status === "failed" && job.comic?.projectId) {
        await refreshStageAfterJobs(job.comic.projectId, job.comic.stage);
      }
    }
  }

  let kickChain = Promise.resolve();

  function kick() {
    const run = async () => {
      await runner.kick();
      await syncCompletedJobs();
    };
    kickChain = kickChain.then(run, run);
    return kickChain;
  }

  async function whenIdle() {
    await kickChain;
    await runner.whenIdle();
    await kickChain;
  }

  async function setStageRunning(projectId, stage) {
    const bundle = await store.getProject(projectId);
    if (!bundle) return null;
    const stages = {
      ...bundle.project.stages,
      [stage]: { ...bundle.project.stages[stage], status: "running", approvedAt: null },
    };
    return store.updateProject(projectId, { stages });
  }

  /**
   * Older projects may still have clips locked after shots approve (pre-interleave).
   * Heal once so per-shot continuity works without re-approving shots.
   */
  async function healParallelVisualStages(projectId, bundle) {
    const stages = bundle.project.stages;
    if (stages.shots?.status !== "approved") return bundle;
    let changed = false;
    const next = { ...stages };
    for (const key of ["frames", "clips"]) {
      next[key] = { ...stages[key] };
      if (next[key].status === "locked") {
        next[key] = { status: "draft", approvedAt: null, note: null };
        changed = true;
      }
    }
    if (!changed) return bundle;
    return store.updateProject(projectId, { stages: next });
  }

  async function generateStage(projectId, stage, options = {}) {
    let bundle = await store.getProject(projectId);
    if (!bundle) return { error: "not_found", message: "project not found" };
    if (stage === "frames" || stage === "clips") {
      bundle = (await healParallelVisualStages(projectId, bundle)) || bundle;
    }
    const gate = canGenerate(bundle.project.stages, stage);
    if (!gate.ok) return gate;

    if (!env.DASHSCOPE_API_KEY && !options.allowMissingKey) {
      return { error: "comic_not_configured", message: "DASHSCOPE_API_KEY is not configured" };
    }

    await setStageRunning(projectId, stage);
    const jobs = [];

    if (stage === "script") {
      const result = await enqueueJob({
        projectId,
        stage,
        kind: "text",
        modelId: options.model || DEFAULT_MODELS.script,
        prompt: scriptUserPrompt(bundle.project),
        params: {
          system: scriptSystemPrompt(),
          temperature: 0.7,
          top_p: 0.8,
          max_tokens: 2048,
        },
      });
      if (result.error) return result;
      jobs.push(result.job);
    } else if (stage === "cast") {
      const result = await enqueueJob({
        projectId,
        stage,
        kind: "text",
        modelId: options.model || DEFAULT_MODELS.script,
        prompt: castUserPrompt(bundle.project, currentScriptBody(bundle.script)),
        params: {
          system: castSystemPrompt(),
          temperature: 0.6,
          top_p: 0.8,
          max_tokens: 2048,
        },
      });
      if (result.error) return result;
      jobs.push(result.job);
    } else if (stage === "shots") {
      const result = await enqueueJob({
        projectId,
        stage,
        kind: "text",
        modelId: options.model || DEFAULT_MODELS.script,
        prompt: shotsUserPrompt(
          bundle.project,
          currentScriptBody(bundle.script),
          bundle.cast.characters,
        ),
        params: {
          system: shotsSystemPrompt(),
          temperature: 0.6,
          top_p: 0.8,
          max_tokens: 3072,
        },
      });
      if (result.error) return result;
      jobs.push(result.job);
    } else if (stage === "frames") {
      // Generate in shot order. Cast 定妆 refs are required for identity; continuity is optional seed.
      const missingCast = (bundle.cast.characters || []).filter(
        (c) => !(c.selectedRefIds || []).length,
      );
      if (!(bundle.cast.characters || []).length) {
        return {
          error: "cast_refs_required",
          message: "请先在「角色」阶段生成并选用定妆图，再生成关键帧",
        };
      }
      if (missingCast.length) {
        return {
          error: "cast_refs_required",
          message: `角色 ${missingCast.map((c) => c.name || c.id).join("、")} 尚未选用定妆图，无法保证形象一致`,
          missing: missingCast.map((c) => c.id),
        };
      }
      const shotIds = new Set(options.shotIds || bundle.shots.shots.map((s) => s.id));
      const targets = orderedShots(bundle).filter((s) => shotIds.has(s.id));
      if (!targets.length) return { error: "no_shots", message: "no shots to generate" };
      for (const shot of targets) {
        let liveBundle = await store.getProject(projectId);
        const castRefs = await collectCharacterRefDataUrls(liveBundle, projectId);
        if (!castRefs.length) {
          return {
            error: "cast_refs_required",
            message: "定妆图文件缺失，请重新生成并选用角色定妆",
          };
        }
        const continuity = await continuityFrameDataUrl(projectId, liveBundle, shot);
        liveBundle = (await store.getProject(projectId)) || liveBundle;
        // Identity first (up to 3 cast refs), then continuity if a slot remains (max 4).
        const images = [];
        for (const url of castRefs) {
          if (images.length >= 3) break;
          images.push(url);
        }
        if (continuity?.dataUrl && images.length < 4) images.push(continuity.dataUrl);
        const media = { images };
        const basePrompt = framePrompt(liveBundle.project, shot, liveBundle.cast.characters, {
          continuity: Boolean(continuity),
        });
        const prompt = options.refineHint
          ? `${basePrompt}. Refine direction: ${String(options.refineHint).slice(0, 500)}`
          : basePrompt;
        const result = await enqueueJob({
          projectId,
          stage,
          kind: "image",
          modelId: options.model || DEFAULT_MODELS.frames,
          prompt,
          params: {
            size: "720*1280",
            n: 1,
            watermark: false,
            thinking_mode: true,
            negative_prompt:
              "different face, different hairstyle, different outfit, identity drift, redesigned character",
          },
          media,
          source: {
            shotId: shot.id,
            autoSelect: true,
            generation: Date.now(),
            continuity: Boolean(continuity),
            castRefCount: castRefs.length,
          },
        });
        if (result.error) return result;
        jobs.push(result.job);
      }
    } else if (stage === "clips") {
      // Ordered: first_frame = this shot keyframe; last_frame = next shot keyframe when present.
      // After each clip materializes, last frame is bridged into the next shot's selectedFrame.
      const shotIds = new Set(options.shotIds || bundle.shots.shots.map((s) => s.id));
      const targets = orderedShots(bundle).filter((s) => shotIds.has(s.id));
      for (const shot of targets) {
        let liveBundle = await store.getProject(projectId);
        let first = shot.selectedFrameId
          ? await readAssetDataUrl(projectId, liveBundle, shot.selectedFrameId)
          : null;
        if (!first) {
          const bridged = await continuityFrameDataUrl(projectId, liveBundle, shot);
          liveBundle = (await store.getProject(projectId)) || liveBundle;
          if (bridged) {
            first = bridged;
            const shots = (liveBundle.shots.shots || []).map((s) =>
              s.id === shot.id ? { ...s, selectedFrameId: bridged.asset.id } : s,
            );
            await store.saveShots(projectId, { ...liveBundle.shots, shots });
            liveBundle = await store.getProject(projectId);
          }
        }
        if (!first) {
          return {
            error: "missing_frame",
            message: `shot ${shot.id} needs a keyframe (or previous clip for continuity)`,
          };
        }

        const next = nextShotAfter(liveBundle, shot.id);
        let lastFrameUrls = undefined;
        if (next?.selectedFrameId) {
          const last = await readAssetDataUrl(projectId, liveBundle, next.selectedFrameId);
          if (last) lastFrameUrls = [last.dataUrl];
        }

        const basePrompt = clipPrompt(shot, { bridgesToNext: Boolean(lastFrameUrls) });
        const prompt = options.refineHint
          ? `${basePrompt}. Refine direction: ${String(options.refineHint).slice(0, 500)}`
          : basePrompt;
        const media = { images: [first.dataUrl] };
        if (lastFrameUrls) media.lastFrame = lastFrameUrls;

        const result = await enqueueJob({
          projectId,
          stage,
          kind: "video",
          modelId: options.model || DEFAULT_MODELS.clips,
          prompt,
          params: {
            resolution: "720P",
            duration: Math.min(10, Math.max(3, shot.durationHint || 5)),
            watermark: false,
            prompt_extend: true,
          },
          media,
          source: {
            shotId: shot.id,
            autoSelect: true,
            generation: Date.now(),
            bridgesToNext: Boolean(lastFrameUrls),
          },
        });
        if (result.error) return result;
        jobs.push(result.job);
      }
    } else if (stage === "voice") {
      const shotIds = options.shotIds || bundle.shots.shots.map((s) => s.id);
      const targets = bundle.shots.shots.filter((s) => shotIds.includes(s.id));
      for (const shot of targets) {
        const lines = [];
        if (shot.narration) {
          lines.push({ id: `${shot.id}:narration`, text: shot.narration });
        }
        for (const dlg of shot.dialogue || []) {
          lines.push({ id: dlg.id, text: dlg.text });
        }
        for (const line of lines) {
          const result = await enqueueJob({
            projectId,
            stage,
            kind: "speech",
            modelId: options.model || DEFAULT_MODELS.voice,
            prompt: line.text,
            params: { voice: "longanhuan", format: "wav", sample_rate: "24000" },
            source: {
              shotId: shot.id,
              lineId: line.id,
              autoSelect: true,
              generation: Date.now(),
            },
          });
          if (result.error) return result;
          jobs.push(result.job);
        }
      }
      if (!jobs.length) {
        // No dialogue: mark reviewing immediately
        const latest = await store.getProject(projectId);
        await store.updateProject(projectId, {
          stages: {
            ...latest.project.stages,
            voice: { status: "reviewing", approvedAt: null, note: null },
          },
        });
      }
    } else if (stage === "edit") {
      return exportProject(projectId, options);
    } else {
      return { error: "invalid_stage", message: `cannot generate ${stage}` };
    }

    void kick().catch((error) => console.error("[comic] kick failed:", error));
    return { ok: true, jobs };
  }

  async function collectCharacterRefDataUrls(bundle, projectId) {
    // One primary 定妆 per character (first selectedRefId) — keeps identity stable and leaves
    // media slots for other cast members / continuity.
    const urls = [];
    for (const character of bundle.cast.characters || []) {
      const refId = (character.selectedRefIds || [])[0];
      if (!refId) continue;
      const asset = bundle.assets.find((a) => a.id === refId);
      if (!asset) continue;
      const buffer = await store.readFile(projectId, asset.path);
      if (!buffer) continue;
      urls.push(`data:${asset.mime || "image/png"};base64,${buffer.toString("base64")}`);
    }
    return urls;
  }

  async function generateCastImages(projectId, options = {}) {
    const bundle = await store.getProject(projectId);
    if (!bundle) return { error: "not_found", message: "project not found" };
    if (bundle.project.stages.cast.status === "locked") {
      return { error: "stage_locked", message: "cast is locked" };
    }
    if (bundle.project.stages.script.status !== "approved") {
      return { error: "prev_not_approved", message: "script must be approved" };
    }
    const characters = options.characterIds
      ? bundle.cast.characters.filter((c) => options.characterIds.includes(c.id))
      : bundle.cast.characters;
    if (!characters.length) return { error: "no_characters", message: "no characters" };

    await setStageRunning(projectId, "cast");
    const jobs = [];
    for (const character of characters) {
      const result = await enqueueJob({
        projectId,
        stage: "cast",
        kind: "image",
        modelId: options.model || DEFAULT_MODELS.cast,
        prompt: [
          bundle.project.stylePrompt || "cinematic comic illustration",
          "vertical character reference sheet",
          character.visualPrompt || character.name,
        ].join(", "),
        params: { size: "720*1280", n: 1, watermark: false },
        source: { characterId: character.id, autoSelect: true, generation: Date.now() },
      });
      if (result.error) return result;
      jobs.push(result.job);
    }
    void kick().catch((error) => console.error("[comic] kick failed:", error));
    return { ok: true, jobs };
  }

  async function approveStage(projectId, stage, options = {}) {
    // Cast defaults to requiring 定妆 refs; callers may pass requireCastRefs:false to bypass.
    const requireCastRefs =
      options.requireCastRefs !== undefined ? Boolean(options.requireCastRefs) : stage === "cast";
    const bundle = await store.getProject(projectId);
    if (!bundle) return { error: "not_found", message: "project not found" };
    const readiness = readinessForApprove(stage, {
      project: bundle.project,
      script: bundle.script,
      cast: bundle.cast,
      shots: bundle.shots,
      timeline: bundle.timeline,
      requireCastRefs,
      hasExport: (bundle.timeline.exportAssetIds || []).length > 0,
    });
    const gate = canApprove(bundle.project.stages, stage, readiness);
    if (!gate.ok) return gate;
    const stages = stagesAfterApprove(bundle.project.stages, stage, isoNow());
    const updated = await store.updateProject(projectId, { stages });
    return { ok: true, project: updated.project };
  }

  async function rejectStage(projectId, stage) {
    const bundle = await store.getProject(projectId);
    if (!bundle) return { error: "not_found", message: "project not found" };
    if (!STAGES.includes(stage) || stage === "brief") {
      return { error: "invalid_stage", message: "cannot reject this stage" };
    }
    const stages = stagesAfterReject(bundle.project.stages, stage);
    const updated = await store.updateProject(projectId, { stages });
    return { ok: true, project: updated.project };
  }

  async function selectAsset(projectId, { shotId, characterId, kind, assetId }) {
    const bundle = await store.getProject(projectId);
    if (!bundle) return { error: "not_found", message: "project not found" };
    const asset = bundle.assets.find((a) => a.id === assetId);
    if (!asset) return { error: "asset_not_found", message: "asset not found" };

    if (kind === "ref" || asset.kind === "ref") {
      if (!characterId) return { error: "invalid_select", message: "characterId required" };
      const characters = bundle.cast.characters.map((c) => {
        if (c.id !== characterId) return c;
        return { ...c, selectedRefIds: [assetId] };
      });
      const saved = await store.saveCast(projectId, { ...bundle.cast, characters });
      return { ok: true, cast: saved.cast };
    }

    if (!shotId) return { error: "invalid_select", message: "shotId required" };
    const shots = bundle.shots.shots.map((s) => {
      if (s.id !== shotId) return s;
      if (kind === "frame" || asset.kind === "frame") return { ...s, selectedFrameId: assetId };
      if (kind === "clip" || asset.kind === "clip") return { ...s, selectedClipId: assetId };
      if (kind === "voice" || asset.kind === "voice") {
        return { ...s, selectedVoiceIds: [assetId] };
      }
      return s;
    });
    const saved = await store.saveShots(projectId, { ...bundle.shots, shots });
    return { ok: true, shots: saved.shots };
  }

  async function exportProject(projectId, options = {}) {
    const bundle = await store.getProject(projectId);
    if (!bundle) return { error: "not_found", message: "project not found" };
    const gate = canGenerate(bundle.project.stages, "edit");
    // export is also allowed when edit is draft/reviewing/stale after voice approved
    if (!gate.ok && gate.error === "prev_not_approved") return gate;
    if (bundle.project.stages.voice.status !== "approved") {
      return { error: "prev_not_approved", message: "voice must be approved before export" };
    }

    await setStageRunning(projectId, "edit");

    const ordered = [...bundle.shots.shots].sort((a, b) => a.order - b.order);
    const clips = [];
    for (const shot of ordered) {
      if (!shot.selectedClipId) {
        return { error: "incomplete", message: `shot ${shot.id} missing clip`, missing: [shot.id] };
      }
      const asset = bundle.assets.find((a) => a.id === shot.selectedClipId);
      if (!asset) return { error: "missing_asset", message: `clip missing for ${shot.id}` };
      const abs = path.join(bundle.paths.files, asset.path);
      clips.push({ abs, durationHint: shot.durationHint });
    }

    const voices = [];
    for (const shot of ordered) {
      for (const voiceId of shot.selectedVoiceIds || []) {
        const asset = bundle.assets.find((a) => a.id === voiceId);
        if (!asset) continue;
        voices.push({ abs: path.join(bundle.paths.files, asset.path) });
      }
    }

    const assetId = randomUUID();
    const filename = `${assetId}.mp4`;
    const outPath = path.join(bundle.paths.files, filename);

    const ffmpeg = await whichFfmpeg(ffmpegPath);
    const useFixture =
      Boolean(options.fixture) && (allowFixtureExport || options.allowFixtureExport);
    try {
      if (useFixture) {
        const { writeFile } = await import("node:fs/promises");
        await writeFile(outPath, tinyMp4Fixture());
      } else if (ffmpeg) {
        await assembleVerticalMp4({
          clips,
          voices,
          outPath,
          workDir: bundle.paths.files,
          ffmpeg,
        });
      } else if (allowFixtureExport || options.allowFixtureExport) {
        const { writeFile } = await import("node:fs/promises");
        await writeFile(outPath, tinyMp4Fixture());
      } else {
        return { error: "ffmpeg_missing", message: "ffmpeg is not available" };
      }
    } catch (error) {
      const latest = await store.getProject(projectId);
      await store.updateProject(projectId, {
        stages: {
          ...latest.project.stages,
          edit: { status: "reviewing", approvedAt: null, note: String(error.message || error).slice(0, 300) },
        },
      });
      return { error: "export_failed", message: String(error.message || error).slice(0, 500) };
    }

    const saved = await store.appendAsset(projectId, {
      id: assetId,
      kind: "export",
      path: filename,
      mime: "video/mp4",
      promptSnapshot: "timeline-export",
      paramsSnapshot: { shotCount: clips.length, voiceCount: voices.length },
      jobId: null,
      generation: Date.now(),
    });

    const exportAssetIds = [...(bundle.timeline.exportAssetIds || []), assetId];
    await store.saveTimeline(projectId, {
      shotIds: ordered.map((s) => s.id),
      exportAssetIds,
    });

    const latest = await store.getProject(projectId);
    await store.updateProject(projectId, {
      stages: {
        ...latest.project.stages,
        edit: { status: "reviewing", approvedAt: null, note: null },
      },
    });

    return { ok: true, asset: saved.asset, jobs: [] };
  }

  async function applyRefineJobResult(projectId, stage, job) {
    const loaded = await store.getThread(projectId, stage);
    if (!loaded) return;
    const { thread } = loaded;
    const parsed = parseRefineProposal(job.text);
    const assistantId = randomUUID();
    const messages = [
      ...(thread.messages || []),
      {
        id: assistantId,
        role: "assistant",
        content: parsed.error ? String(job.text).slice(0, 4000) : parsed.summary,
        createdAt: isoNow(),
        jobId: job.id,
      },
    ];
    let proposals = [...(thread.proposals || [])];
    if (!parsed.error) {
      const canonical = canonicalForStage(stage, loaded.bundle);
      const merged = mergePatch(stage, canonical, parsed.patch);
      const preview = formatPatchPreview(stage, merged);
      proposals.push({
        id: randomUUID(),
        fromRevisionId: job.comic?.fromRevisionId || null,
        status: "pending",
        summary: parsed.summary,
        preview,
        patch: merged,
        jobId: job.id,
        createdAt: isoNow(),
      });
      messages[messages.length - 1].content = parsed.summary;
    } else {
      messages[messages.length - 1].content = `未能解析结构化提案。原文：\n${String(job.text).slice(0, 1200)}`;
    }
    await store.saveThread(projectId, stage, { ...thread, messages, proposals });
  }

  async function refineStage(projectId, stage, { message, preset, model } = {}) {
    const bundle = await store.getProject(projectId);
    if (!bundle) return { error: "not_found", message: "project not found" };
    const gate = canRefineStage(bundle.project.stages, stage);
    if (!gate.ok) return gate;
    if (!env.DASHSCOPE_API_KEY) {
      return { error: "comic_not_configured", message: "DASHSCOPE_API_KEY is not configured" };
    }

    const resolved = resolveRefineMessage({ message, preset });
    if (resolved.error) return resolved;
    const userText = resolved;

    const loaded = await store.getThread(projectId, stage);
    const thread = loaded?.thread || emptyThread(stage);
    const userMsg = {
      id: randomUUID(),
      role: "user",
      content: userText,
      createdAt: isoNow(),
      preset: preset || null,
    };
    const messages = [...(thread.messages || []), userMsg];
    await store.saveThread(projectId, stage, { ...thread, messages });

    const fromRevisionId =
      stage === "brief"
        ? bundle.brief?.currentRevisionId
        : stage === "script"
          ? bundle.script.currentRevisionId
          : stage === "cast"
            ? bundle.cast.currentRevisionId
            : bundle.shots.currentRevisionId;

    await setStageRunning(projectId, stage);
    const result = await enqueueJob({
      projectId,
      stage,
      kind: "text",
      modelId: model || DEFAULT_MODELS.script,
      prompt: buildRefineUserPrompt({
        stage,
        bundle,
        canonical: canonicalForStage(stage, bundle),
        message: userText,
        recentMessages: messages,
      }),
      params: {
        system: refineSystemPrompt(stage),
        temperature: 0.6,
        top_p: 0.8,
        max_tokens: 3072,
      },
      source: { action: "refine", fromRevisionId },
    });
    if (result.error) return result;
    void kick().catch((error) => console.error("[comic] kick failed:", error));
    return { ok: true, jobs: [result.job], thread: { ...thread, messages } };
  }

  async function applyProposal(projectId, stage, proposalId) {
    const loaded = await store.getThread(projectId, stage);
    if (!loaded) return { error: "not_found", message: "project not found" };
    const gate = canRefineStage(loaded.bundle.project.stages, stage);
    if (!gate.ok) return gate;

    const proposal = (loaded.thread.proposals || []).find((p) => p.id === proposalId);
    if (!proposal) return { error: "proposal_not_found", message: "proposal not found" };
    if (proposal.status !== "pending") {
      return { error: "proposal_not_pending", message: `proposal is ${proposal.status}` };
    }

    const revId = randomUUID();
    const createdAt = isoNow();
    const patch = proposal.patch;

    if (stage === "brief") {
      const revision = {
        id: revId,
        createdAt,
        source: "refine",
        proposalId,
        jobId: proposal.jobId || null,
        title: patch.title,
        logline: patch.logline,
        stylePrompt: patch.stylePrompt,
        targetSeconds: patch.targetSeconds,
      };
      const brief = {
        currentRevisionId: revId,
        revisions: [...(loaded.bundle.brief.revisions || []), revision],
      };
      await store.saveBrief(projectId, brief);
      await store.updateProject(projectId, {
        title: patch.title,
        logline: patch.logline,
        stylePrompt: patch.stylePrompt,
        targetSeconds: patch.targetSeconds,
        stages: {
          ...loaded.bundle.project.stages,
          brief: { status: "reviewing", approvedAt: null, note: null },
        },
      });
    } else if (stage === "script") {
      const revision = {
        id: revId,
        createdAt,
        source: "refine",
        proposalId,
        jobId: proposal.jobId || null,
        title: patch.title,
        body: coerceText(patch.body),
        beats: patch.beats || [],
      };
      await store.saveScript(projectId, {
        currentRevisionId: revId,
        revisions: [...(loaded.bundle.script.revisions || []), revision],
      });
      await store.updateProject(projectId, {
        stages: {
          ...loaded.bundle.project.stages,
          script: { status: "reviewing", approvedAt: null, note: null },
        },
      });
    } else if (stage === "cast") {
      const characters = patch.characters || [];
      const revision = {
        id: revId,
        createdAt,
        source: "refine",
        proposalId,
        jobId: proposal.jobId || null,
        characters,
      };
      await store.saveCast(projectId, {
        characters,
        currentRevisionId: revId,
        revisions: [...(loaded.bundle.cast.revisions || []), revision],
      });
      await store.updateProject(projectId, {
        stages: {
          ...loaded.bundle.project.stages,
          cast: { status: "reviewing", approvedAt: null, note: null },
        },
      });
    } else if (stage === "shots") {
      const shots = patch.shots || [];
      const revision = {
        id: revId,
        createdAt,
        source: "refine",
        proposalId,
        jobId: proposal.jobId || null,
        shots,
      };
      await store.saveShots(projectId, {
        shots,
        currentRevisionId: revId,
        revisions: [...(loaded.bundle.shots.revisions || []), revision],
      });
      await store.saveTimeline(projectId, {
        shotIds: shots.map((s) => s.id),
        exportAssetIds: loaded.bundle.timeline.exportAssetIds || [],
      });
      await store.updateProject(projectId, {
        stages: {
          ...loaded.bundle.project.stages,
          shots: { status: "reviewing", approvedAt: null, note: null },
        },
      });
    } else {
      return { error: "invalid_stage", message: "cannot apply for stage" };
    }

    const proposals = (loaded.thread.proposals || []).map((p) =>
      p.id === proposalId ? { ...p, status: "applied", appliedRevisionId: revId } : p,
    );
    await store.saveThread(projectId, stage, { ...loaded.thread, proposals });
    const fresh = await store.getProject(projectId);
    const threadFresh = await store.getThread(projectId, stage);
    return { ok: true, project: fresh.project, brief: fresh.brief, script: fresh.script, cast: fresh.cast, shots: fresh.shots, thread: threadFresh.thread };
  }

  async function discardProposal(projectId, stage, proposalId) {
    const loaded = await store.getThread(projectId, stage);
    if (!loaded) return { error: "not_found", message: "project not found" };
    const proposal = (loaded.thread.proposals || []).find((p) => p.id === proposalId);
    if (!proposal) return { error: "proposal_not_found", message: "proposal not found" };
    if (proposal.status !== "pending") {
      return { error: "proposal_not_pending", message: `proposal is ${proposal.status}` };
    }
    const proposals = (loaded.thread.proposals || []).map((p) =>
      p.id === proposalId ? { ...p, status: "discarded" } : p,
    );
    const saved = await store.saveThread(projectId, stage, { ...loaded.thread, proposals });
    return { ok: true, thread: saved.thread };
  }

  return {
    store,
    jobStore,
    runner,
    kick,
    whenIdle,
    syncCompletedJobs,
    generateStage,
    generateCastImages,
    approveStage,
    rejectStage,
    selectAsset,
    exportProject,
    refineStage,
    applyProposal,
    discardProposal,
    pullContinuityFromPrev,
    currentScriptBody,
    currentRevision,
    REFINE_PRESETS,
  };
}
