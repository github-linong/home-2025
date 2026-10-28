import path from "node:path";
import { randomUUID } from "node:crypto";
import { Router } from "express";
import { fileURLToPath } from "node:url";
import { publicCatalog, sanitizeJobInput, sanitizeMedia } from "./studio-catalog.js";
import { createStudioStore } from "./studio-store.js";
import { createStudioRunner } from "./studio-runner.js";

const DEFAULT_DIR = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../data/studio",
);

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function createRateLimiter({ maxRequests = 12, windowMs = 60_000 } = {}) {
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

export function toPublicJob(job) {
  return {
    id: job.id,
    kind: job.kind,
    model: job.model,
    label: job.label,
    prompt: job.prompt,
    params: job.params,
    status: job.status,
    phase: job.phase,
    error: job.error || null,
    detail: job.detail || null,
    text: job.text || null,
    mediaCount: job.mediaCount || {},
    files: (job.files || []).map((file, index) => ({
      url: `/api/demo/studio/jobs/${job.id}/file/${index}`,
      mime: file.mime,
      bytes: file.bytes,
    })),
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
  };
}

export function createStudioRouter({
  env = process.env,
  fetchImpl = globalThis.fetch,
  dataDir = DEFAULT_DIR,
  now = () => Date.now(),
  pollIntervalMs = 3000,
  maxRequests = 12,
  windowMs = 60_000,
  autostart = true,
} = {}) {
  const store = createStudioStore(dataDir);
  const runner = createStudioRunner({ store, env, fetchImpl, now });
  const router = Router();
  const allowRequest = createRateLimiter({ maxRequests, windowMs });

  router.get("/models", (_req, res) => {
    res.json({ ok: true, ...publicCatalog() });
  });

  router.get("/jobs", async (_req, res) => {
    const jobs = await store.list();
    res.set("Cache-Control", "no-store");
    res.json({ ok: true, jobs: jobs.map(toPublicJob) });
  });

  router.post("/jobs", async (req, res) => {
    if (!env.DASHSCOPE_API_KEY) {
      res.status(503).json({
        ok: false,
        error: "studio_not_configured",
        message: "DASHSCOPE_API_KEY is not configured",
      });
      return;
    }
    const kind = typeof req.body?.kind === "string" ? req.body.kind : "";
    const modelId = typeof req.body?.model === "string" ? req.body.model : "";
    const sanitized = sanitizeJobInput(kind, modelId, req.body?.prompt, req.body?.params);
    if (sanitized.error) {
      res.status(400).json({ ok: false, error: sanitized.error, message: sanitized.message });
      return;
    }
    const mediaResult = sanitizeMedia(sanitized.model, req.body?.media);
    if (mediaResult.error) {
      res.status(400).json({ ok: false, error: mediaResult.error, message: mediaResult.message });
      return;
    }
    const clientKey = req.ip || req.socket.remoteAddress || "unknown";
    if (!allowRequest(clientKey)) {
      res.set("Retry-After", String(Math.ceil(windowMs / 1000)));
      res.status(429).json({ ok: false, error: "rate_limited" });
      return;
    }
    const nowIso = new Date().toISOString();
    const job = await store.create({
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
    });
    // Start work before responding so a fast client cannot observe an idle runner.
    const pending = runner.kick();
    res.status(202).json({ ok: true, job: toPublicJob(job) });
    void pending.catch((error) => console.error("[studio] kick failed:", error));
  });

  router.get("/jobs/:id", async (req, res) => {
    if (!ID_RE.test(req.params.id)) {
      res.status(404).json({ ok: false, error: "not_found" });
      return;
    }
    const job = await store.get(req.params.id);
    if (!job) {
      res.status(404).json({ ok: false, error: "not_found" });
      return;
    }
    res.set("Cache-Control", "no-store");
    res.json({ ok: true, job: toPublicJob(job) });
  });

  router.get("/jobs/:id/file/:index", async (req, res) => {
    if (!ID_RE.test(req.params.id)) {
      res.status(404).end();
      return;
    }
    const index = Number(req.params.index);
    const job = await store.get(req.params.id);
    const file = Number.isInteger(index) ? job?.files?.[index] : null;
    if (!file) {
      res.status(404).end();
      return;
    }
    const buffer = await store.readFile(file.filename);
    if (!buffer) {
      res.status(404).end();
      return;
    }
    res.set({
      "Content-Type": file.mime || "application/octet-stream",
      "Content-Length": String(buffer.length),
      "Cache-Control": "private, max-age=86400",
      "X-Content-Type-Options": "nosniff",
    });
    res.send(buffer);
  });

  router.delete("/jobs/:id", async (req, res) => {
    if (!ID_RE.test(req.params.id)) {
      res.status(404).json({ ok: false, error: "not_found" });
      return;
    }
    const removed = await store.remove(req.params.id);
    if (!removed) {
      res.status(404).json({ ok: false, error: "not_found" });
      return;
    }
    res.json({ ok: true });
  });

  let timer = null;
  if (autostart && pollIntervalMs > 0) {
    timer = setInterval(() => {
      void runner.kick().catch((error) => console.error("[studio] poll failed:", error));
    }, pollIntervalMs);
    timer.unref?.();
  }
  if (autostart) {
    void store.recover().then(() => runner.kick()).catch((error) => {
      console.error("[studio] recover failed:", error);
    });
  }

  router.close = () => {
    if (timer) clearInterval(timer);
  };
  router.kick = () => runner.kick();
  router.whenIdle = () => runner.whenIdle();
  router.store = store;
  return router;
}
