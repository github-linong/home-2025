import path from "node:path";
import { fileURLToPath } from "node:url";
import { Router } from "express";
import { createComicStore } from "./store.js";
import { createComicService } from "./service.js";
import { STAGES, isoNow } from "./schema.js";
import { REFINE_PRESETS, REFINE_STAGES } from "./refine.js";

const DEFAULT_DIR = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../data/comic",
);

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function createRateLimiter({ maxRequests = 20, windowMs = 60_000 } = {}) {
  const clients = new Map();
  return (key) => {
    if (maxRequests <= 0) return false;
    const now = Date.now();
    const current = clients.get(key);
    if (!current || now - current.startedAt >= windowMs) {
      clients.set(key, { count: 1, startedAt: now });
      return true;
    }
    current.count += 1;
    return current.count <= maxRequests;
  };
}

function publicAsset(projectId, asset, apiBase) {
  return {
    ...asset,
    url: `${apiBase}/projects/${projectId}/assets/${asset.id}/file`,
  };
}

function publicJob(job, apiBase) {
  return {
    id: job.id,
    kind: job.kind,
    model: job.model,
    label: job.label,
    prompt: job.prompt,
    status: job.status,
    phase: job.phase,
    error: job.error || null,
    detail: job.detail || null,
    text: job.text || null,
    comic: job.comic || null,
    files: (job.files || []).map((file, index) => ({
      url: `${apiBase}/jobs/${job.id}/file/${index}`,
      mime: file.mime,
      bytes: file.bytes,
    })),
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
  };
}

function publicBundle(bundle, apiBase) {
  return {
    project: bundle.project,
    brief: bundle.brief || { currentRevisionId: null, revisions: [] },
    script: bundle.script,
    cast: bundle.cast,
    shots: bundle.shots,
    timeline: bundle.timeline,
    assets: (bundle.assets || []).map((a) => publicAsset(bundle.project.id, a, apiBase)),
  };
}

export function createComicRouter({
  env = process.env,
  fetchImpl = globalThis.fetch,
  dataDir = DEFAULT_DIR,
  now = () => Date.now(),
  pollIntervalMs = 3000,
  maxRequests = 20,
  windowMs = 60_000,
  autostart = true,
  allowFixtureExport = false,
  apiBase = "/api/comic",
} = {}) {
  const store = createComicStore(dataDir);
  const service = createComicService({
    store,
    env,
    fetchImpl,
    now,
    allowFixtureExport,
  });
  const router = Router();
  const allowRequest = createRateLimiter({ maxRequests, windowMs });

  function clientOk(req, res) {
    const clientKey = req.ip || req.socket.remoteAddress || "unknown";
    if (!allowRequest(clientKey)) {
      res.set("Retry-After", String(Math.ceil(windowMs / 1000)));
      res.status(429).json({ ok: false, error: "rate_limited" });
      return false;
    }
    return true;
  }

  router.get("/health", (_req, res) => {
    res.json({ ok: true, service: "comic-studio", apiBase });
  });

  router.get("/refine-presets", (_req, res) => {
    res.json({
      ok: true,
      stages: REFINE_STAGES,
      presets: Object.entries(REFINE_PRESETS).map(([id, value]) => ({
        id,
        label: value.label,
        message: value.message,
      })),
    });
  });

  router.get("/projects", async (_req, res) => {
    const projects = await store.listProjects();
    res.set("Cache-Control", "no-store");
    res.json({ ok: true, projects });
  });

  router.post("/projects", async (req, res) => {
    if (!clientOk(req, res)) return;
    const created = await store.createProject({
      title: req.body?.title,
      logline: req.body?.logline,
      stylePrompt: req.body?.stylePrompt,
      targetSeconds: req.body?.targetSeconds,
    });
    if (created.error) {
      res.status(400).json({ ok: false, error: created.error, message: created.message });
      return;
    }
    res.status(201).json({ ok: true, ...publicBundle(created, apiBase) });
  });

  router.get("/projects/:id", async (req, res) => {
    if (!ID_RE.test(req.params.id)) {
      res.status(404).json({ ok: false, error: "not_found" });
      return;
    }
    const bundle = await store.getProject(req.params.id);
    if (!bundle) {
      res.status(404).json({ ok: false, error: "not_found" });
      return;
    }
    await service.syncCompletedJobs();
    const fresh = await store.getProject(req.params.id);
    res.set("Cache-Control", "no-store");
    res.json({ ok: true, ...publicBundle(fresh, apiBase) });
  });

  router.patch("/projects/:id", async (req, res) => {
    if (!ID_RE.test(req.params.id)) {
      res.status(404).json({ ok: false, error: "not_found" });
      return;
    }
    const patch = {};
    if (typeof req.body?.title === "string") patch.title = req.body.title.trim().slice(0, 120);
    if (typeof req.body?.logline === "string") patch.logline = req.body.logline.trim().slice(0, 2000);
    if (typeof req.body?.stylePrompt === "string") {
      patch.stylePrompt = req.body.stylePrompt.trim().slice(0, 2000);
    }
    if (req.body?.targetSeconds != null) {
      const seconds = Number(req.body.targetSeconds);
      if (!Number.isFinite(seconds) || seconds < 5 || seconds > 180) {
        res.status(400).json({ ok: false, error: "invalid_duration" });
        return;
      }
      patch.targetSeconds = Math.round(seconds);
    }
    const updated = await store.updateProject(req.params.id, patch);
    if (!updated) {
      res.status(404).json({ ok: false, error: "not_found" });
      return;
    }
    res.json({ ok: true, project: updated.project });
  });

  router.post("/projects/:id/stages/:stage/generate", async (req, res) => {
    if (!ID_RE.test(req.params.id)) {
      res.status(404).json({ ok: false, error: "not_found" });
      return;
    }
    if (!clientOk(req, res)) return;
    const stage = req.params.stage;
    if (!STAGES.includes(stage)) {
      res.status(400).json({ ok: false, error: "invalid_stage" });
      return;
    }
    if (!env.DASHSCOPE_API_KEY && !req.body?.fixture) {
      res.status(503).json({
        ok: false,
        error: "comic_not_configured",
        message: "DASHSCOPE_API_KEY is not configured",
      });
      return;
    }

    let result;
    if (stage === "cast" && req.body?.imagesOnly) {
      result = await service.generateCastImages(req.params.id, {
        characterIds: req.body?.characterIds,
        model: req.body?.model,
      });
    } else {
      result = await service.generateStage(req.params.id, stage, {
        shotIds: req.body?.shotIds,
        characterIds: req.body?.characterIds,
        model: req.body?.model,
        refineHint: req.body?.refineHint,
        allowFixtureExport: allowFixtureExport || Boolean(req.body?.fixture),
      });
    }

    if (result.error) {
      const status =
        result.error === "not_found"
          ? 404
          : result.error === "prev_not_approved" || result.error === "stage_locked"
            ? 409
            : result.error === "comic_not_configured"
              ? 503
              : 400;
      res.status(status).json({ ok: false, ...result });
      return;
    }
    res.status(202).json({
      ok: true,
      jobs: (result.jobs || []).map((job) => publicJob(job, apiBase)),
      asset: result.asset || null,
    });
  });

  router.post("/projects/:id/stages/:stage/approve", async (req, res) => {
    if (!ID_RE.test(req.params.id)) {
      res.status(404).json({ ok: false, error: "not_found" });
      return;
    }
    const stage = req.params.stage;
    const result = await service.approveStage(req.params.id, stage, {
      // undefined → service defaults cast to require refs; explicit false allows bypass
      requireCastRefs:
        req.body?.requireCastRefs === undefined ? undefined : Boolean(req.body.requireCastRefs),
    });
    if (result.error) {
      const status = result.error === "not_found" ? 404 : result.error === "incomplete" ? 400 : 409;
      res.status(status).json({ ok: false, ...result });
      return;
    }
    res.json({ ok: true, project: result.project });
  });

  router.post("/projects/:id/stages/:stage/reject", async (req, res) => {
    if (!ID_RE.test(req.params.id)) {
      res.status(404).json({ ok: false, error: "not_found" });
      return;
    }
    const stage = req.params.stage;
    const result = await service.rejectStage(req.params.id, stage);
    if (result.error) {
      res.status(result.error === "not_found" ? 404 : 400).json({ ok: false, ...result });
      return;
    }
    res.json({ ok: true, project: result.project });
  });

  router.get("/projects/:id/stages/:stage/thread", async (req, res) => {
    if (!ID_RE.test(req.params.id)) {
      res.status(404).json({ ok: false, error: "not_found" });
      return;
    }
    const stage = req.params.stage;
    if (!REFINE_STAGES.includes(stage)) {
      res.status(400).json({ ok: false, error: "invalid_stage" });
      return;
    }
    await service.syncCompletedJobs();
    const loaded = await store.getThread(req.params.id, stage);
    if (!loaded) {
      res.status(404).json({ ok: false, error: "not_found" });
      return;
    }
    res.set("Cache-Control", "no-store");
    res.json({ ok: true, thread: loaded.thread });
  });

  router.post("/projects/:id/stages/:stage/refine", async (req, res) => {
    if (!ID_RE.test(req.params.id)) {
      res.status(404).json({ ok: false, error: "not_found" });
      return;
    }
    if (!clientOk(req, res)) return;
    const stage = req.params.stage;
    const result = await service.refineStage(req.params.id, stage, {
      message: req.body?.message,
      preset: req.body?.preset,
      model: req.body?.model,
    });
    if (result.error) {
      const status =
        result.error === "not_found"
          ? 404
          : result.error === "stage_approved" ||
              result.error === "stage_locked" ||
              result.error === "prev_not_approved"
            ? 409
            : result.error === "comic_not_configured"
              ? 503
              : 400;
      res.status(status).json({ ok: false, ...result });
      return;
    }
    res.status(202).json({
      ok: true,
      jobs: (result.jobs || []).map((job) => publicJob(job, apiBase)),
      thread: result.thread,
    });
  });

  router.post("/projects/:id/stages/:stage/proposals/:pid/apply", async (req, res) => {
    if (!ID_RE.test(req.params.id) || !ID_RE.test(req.params.pid)) {
      res.status(404).json({ ok: false, error: "not_found" });
      return;
    }
    const result = await service.applyProposal(req.params.id, req.params.stage, req.params.pid);
    if (result.error) {
      const status =
        result.error === "not_found" || result.error === "proposal_not_found"
          ? 404
          : result.error === "stage_approved" || result.error === "stage_locked"
            ? 409
            : 400;
      res.status(status).json({ ok: false, ...result });
      return;
    }
    res.json({ ok: true, ...result });
  });

  router.post("/projects/:id/stages/:stage/proposals/:pid/discard", async (req, res) => {
    if (!ID_RE.test(req.params.id) || !ID_RE.test(req.params.pid)) {
      res.status(404).json({ ok: false, error: "not_found" });
      return;
    }
    const result = await service.discardProposal(req.params.id, req.params.stage, req.params.pid);
    if (result.error) {
      res
        .status(result.error === "not_found" || result.error === "proposal_not_found" ? 404 : 400)
        .json({ ok: false, ...result });
      return;
    }
    res.json({ ok: true, thread: result.thread });
  });

  router.patch("/projects/:id/script", async (req, res) => {
    if (!ID_RE.test(req.params.id)) {
      res.status(404).json({ ok: false, error: "not_found" });
      return;
    }
    const bundle = await store.getProject(req.params.id);
    if (!bundle) {
      res.status(404).json({ ok: false, error: "not_found" });
      return;
    }
    const body = String(req.body?.body || "").trim();
    if (!body) {
      res.status(400).json({ ok: false, error: "empty_script" });
      return;
    }
    const revId = cryptoRandom();
    const revision = {
      id: revId,
      createdAt: isoNow(),
      source: "human",
      jobId: null,
      title: String(req.body?.title || bundle.project.title).slice(0, 120),
      body: body.slice(0, 20000),
      beats: Array.isArray(req.body?.beats) ? req.body.beats : currentBeats(bundle.script),
    };
    const script = {
      currentRevisionId: revId,
      revisions: [...bundle.script.revisions, revision],
    };
    const saved = await store.saveScript(req.params.id, script);
    if (bundle.project.stages.script.status === "locked") {
      // ignore
    } else if (["draft", "stale", "reviewing"].includes(bundle.project.stages.script.status)) {
      await store.updateProject(req.params.id, {
        stages: {
          ...saved.project.stages,
          script: { status: "reviewing", approvedAt: null, note: null },
        },
      });
    }
    const fresh = await store.getProject(req.params.id);
    res.json({ ok: true, script: fresh.script, project: fresh.project });
  });

  router.patch("/projects/:id/cast", async (req, res) => {
    if (!ID_RE.test(req.params.id)) {
      res.status(404).json({ ok: false, error: "not_found" });
      return;
    }
    const bundle = await store.getProject(req.params.id);
    if (!bundle) {
      res.status(404).json({ ok: false, error: "not_found" });
      return;
    }
    if (!Array.isArray(req.body?.characters)) {
      res.status(400).json({ ok: false, error: "invalid_cast" });
      return;
    }
    const revId = cryptoRandom();
    const characters = req.body.characters;
    const cast = {
      characters,
      currentRevisionId: revId,
      revisions: [
        ...bundle.cast.revisions,
        { id: revId, createdAt: isoNow(), source: "human", characters },
      ],
    };
    const saved = await store.saveCast(req.params.id, cast);
    res.json({ ok: true, cast: saved.cast });
  });

  router.patch("/projects/:id/shots", async (req, res) => {
    if (!ID_RE.test(req.params.id)) {
      res.status(404).json({ ok: false, error: "not_found" });
      return;
    }
    const bundle = await store.getProject(req.params.id);
    if (!bundle) {
      res.status(404).json({ ok: false, error: "not_found" });
      return;
    }
    if (!Array.isArray(req.body?.shots)) {
      res.status(400).json({ ok: false, error: "invalid_shots" });
      return;
    }
    const revId = cryptoRandom();
    const shots = req.body.shots;
    const shotsDoc = {
      shots,
      currentRevisionId: revId,
      revisions: [
        ...bundle.shots.revisions,
        { id: revId, createdAt: isoNow(), source: "human", shots },
      ],
    };
    const saved = await store.saveShots(req.params.id, shotsDoc);
    await store.saveTimeline(req.params.id, {
      shotIds: shots.map((s) => s.id),
      exportAssetIds: bundle.timeline.exportAssetIds || [],
    });
    const fresh = await store.getProject(req.params.id);
    res.json({ ok: true, shots: fresh.shots, timeline: fresh.timeline });
  });

  router.post("/projects/:id/shots/:shotId/pull-continuity", async (req, res) => {
    if (!ID_RE.test(req.params.id)) {
      res.status(404).json({ ok: false, error: "not_found" });
      return;
    }
    const result = await service.pullContinuityFromPrev(req.params.id, req.params.shotId);
    if (result.error) {
      const status =
        result.error === "not_found" || result.error === "shot_not_found"
          ? 404
          : result.error === "prev_clip_missing"
            ? 409
            : 400;
      res.status(status).json({ ok: false, ...result });
      return;
    }
    const bundle = await store.getProject(req.params.id);
    res.status(201).json({
      ok: true,
      asset: publicAsset(req.params.id, result.asset, apiBase),
      shots: result.shots,
      assets: (bundle.assets || []).map((a) => publicAsset(req.params.id, a, apiBase)),
    });
  });

  router.post("/projects/:id/select", async (req, res) => {
    if (!ID_RE.test(req.params.id)) {
      res.status(404).json({ ok: false, error: "not_found" });
      return;
    }
    const result = await service.selectAsset(req.params.id, {
      shotId: req.body?.shotId,
      characterId: req.body?.characterId,
      kind: req.body?.kind,
      assetId: req.body?.assetId,
    });
    if (result.error) {
      res.status(result.error === "not_found" ? 404 : 400).json({ ok: false, ...result });
      return;
    }
    res.json({ ok: true, ...result });
  });

  router.get("/projects/:id/assets", async (req, res) => {
    if (!ID_RE.test(req.params.id)) {
      res.status(404).json({ ok: false, error: "not_found" });
      return;
    }
    const bundle = await store.getProject(req.params.id);
    if (!bundle) {
      res.status(404).json({ ok: false, error: "not_found" });
      return;
    }
    let assets = bundle.assets || [];
    if (req.query.shotId) assets = assets.filter((a) => a.shotId === req.query.shotId);
    if (req.query.kind) assets = assets.filter((a) => a.kind === req.query.kind);
    if (req.query.characterId) {
      assets = assets.filter((a) => a.characterId === req.query.characterId);
    }
    res.set("Cache-Control", "no-store");
    res.json({
      ok: true,
      assets: assets.map((a) => publicAsset(req.params.id, a, apiBase)),
    });
  });

  router.get("/projects/:id/assets/:assetId/file", async (req, res) => {
    if (!ID_RE.test(req.params.id) || !ID_RE.test(req.params.assetId)) {
      res.status(404).end();
      return;
    }
    const bundle = await store.getProject(req.params.id);
    const asset = bundle?.assets?.find((a) => a.id === req.params.assetId);
    if (!asset) {
      res.status(404).end();
      return;
    }
    const buffer = await store.readFile(req.params.id, asset.path);
    if (!buffer) {
      res.status(404).end();
      return;
    }
    res.set({
      "Content-Type": asset.mime || "application/octet-stream",
      "Content-Length": String(buffer.length),
      "Cache-Control": "private, max-age=86400",
      "X-Content-Type-Options": "nosniff",
    });
    res.send(buffer);
  });

  router.get("/projects/:id/jobs", async (req, res) => {
    if (!ID_RE.test(req.params.id)) {
      res.status(404).json({ ok: false, error: "not_found" });
      return;
    }
    await service.syncCompletedJobs();
    const jobs = (await service.jobStore.list()).filter(
      (job) => job.comic?.projectId === req.params.id,
    );
    res.set("Cache-Control", "no-store");
    res.json({ ok: true, jobs: jobs.map((job) => publicJob(job, apiBase)) });
  });

  router.get("/jobs/:id/file/:index", async (req, res) => {
    if (!ID_RE.test(req.params.id)) {
      res.status(404).end();
      return;
    }
    const index = Number(req.params.index);
    const job = await service.jobStore.get(req.params.id);
    const file = Number.isInteger(index) ? job?.files?.[index] : null;
    if (!file) {
      res.status(404).end();
      return;
    }
    const buffer = await service.jobStore.readFile(file.filename);
    if (!buffer) {
      res.status(404).end();
      return;
    }
    res.set({
      "Content-Type": file.mime || "application/octet-stream",
      "Content-Length": String(buffer.length),
      "Cache-Control": "private, max-age=86400",
    });
    res.send(buffer);
  });

  router.post("/projects/:id/export", async (req, res) => {
    if (!ID_RE.test(req.params.id)) {
      res.status(404).json({ ok: false, error: "not_found" });
      return;
    }
    if (!clientOk(req, res)) return;
    const result = await service.exportProject(req.params.id, {
      fixture: Boolean(req.body?.fixture),
      allowFixtureExport: allowFixtureExport || Boolean(req.body?.fixture),
    });
    if (result.error) {
      const status = result.error === "not_found" ? 404 : result.error === "prev_not_approved" ? 409 : 400;
      res.status(status).json({ ok: false, ...result });
      return;
    }
    res.status(201).json({
      ok: true,
      asset: publicAsset(req.params.id, result.asset, apiBase),
    });
  });

  let timer = null;
  if (autostart && pollIntervalMs > 0) {
    timer = setInterval(() => {
      void service.kick().catch((error) => console.error("[comic] poll failed:", error));
    }, pollIntervalMs);
    timer.unref?.();
  }
  if (autostart) {
    void service.jobStore.recover().then(() => service.kick()).catch((error) => {
      console.error("[comic] recover failed:", error);
    });
  }

  router.close = () => {
    if (timer) clearInterval(timer);
  };
  router.kick = () => service.kick();
  router.whenIdle = () => service.whenIdle();
  router.store = store;
  router.service = service;
  return router;
}

function cryptoRandom() {
  return globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function currentBeats(script) {
  const rev = (script?.revisions || []).find((r) => r.id === script.currentRevisionId);
  return rev?.beats || [];
}
