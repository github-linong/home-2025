import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import express from "express";
import { createComicRouter } from "../src/comic/routes.js";
import {
  buildProjectContext,
  buildRefineUserPrompt,
  canRefineStage,
  formatPatchPreview,
  mergePatch,
} from "../src/comic/refine.js";
import { coerceText, initialStages, stagesAfterApprove } from "../src/comic/schema.js";

const ENV = { DASHSCOPE_API_KEY: "test-key" };

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

async function withServer(router, fn) {
  const app = express();
  app.use(express.json({ limit: "40mb" }));
  app.use("/api/comic", router);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    await fn(`http://127.0.0.1:${port}/api/comic`);
  } finally {
    router.close();
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
}

async function makeRouter(fetchImpl) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "comic-refine-"));
  const router = createComicRouter({
    env: ENV,
    fetchImpl,
    dataDir,
    pollIntervalMs: 0,
    autostart: false,
    allowFixtureExport: true,
  });
  return { router, dataDir };
}

describe("comic refine merge", () => {
  it("keeps shot selection pointers when merging patch", () => {
    const merged = mergePatch(
      "shots",
      {
        shots: [
          {
            id: "shot-1",
            order: 1,
            narration: "old",
            dialogue: [],
            visualPrompt: "alley",
            durationHint: 5,
            selectedFrameId: "frame-keep",
            selectedClipId: "clip-keep",
            selectedVoiceIds: ["v1"],
          },
        ],
      },
      {
        shots: [
          {
            id: "shot-1",
            order: 1,
            narration: "new rain",
            visualPrompt: "rain alley",
            durationHint: 4,
          },
        ],
      },
    );
    assert.equal(merged.shots[0].narration, "new rain");
    assert.equal(merged.shots[0].selectedFrameId, "frame-keep");
    assert.equal(merged.shots[0].selectedClipId, "clip-keep");
    assert.deepEqual(merged.shots[0].selectedVoiceIds, ["v1"]);
  });

  it("blocks refine on approved stages", () => {
    let stages = initialStages();
    stages = stagesAfterApprove(stages, "brief");
    stages = stagesAfterApprove(stages, "script");
    assert.equal(canRefineStage(stages, "script").error, "stage_approved");
    assert.equal(canRefineStage(stages, "cast").ok, true);
  });

  it("formats proposals for humans and injects project context into prompts", () => {
    const preview = formatPatchPreview("script", {
      title: "雨夜",
      body: "少年撑伞。",
      beats: [{ id: "b1", summary: "巷口" }],
    });
    assert.match(preview, /标题：雨夜/);
    assert.match(preview, /少年撑伞/);
    assert.equal(preview.includes("{"), false);

    const bundle = {
      project: {
        title: "雨夜短剧",
        logline: "少年遇伞",
        stylePrompt: "水墨",
        aspectRatio: "9:16",
        targetSeconds: 20,
        stages: { brief: { status: "approved" }, script: { status: "reviewing" } },
      },
      script: { currentRevisionId: null, revisions: [] },
      cast: { characters: [] },
      shots: { shots: [] },
    };
    const ctx = buildProjectContext(bundle);
    assert.match(ctx, /雨夜短剧/);
    assert.match(ctx, /少年遇伞/);
    assert.match(ctx, /立项/);

    const prompt = buildRefineUserPrompt({
      stage: "script",
      bundle,
      canonical: { title: "雨夜", body: "原稿", beats: [] },
      message: "加强冲突",
      recentMessages: [],
    });
    assert.match(prompt, /竖屏|漫剧|剧本/);
    assert.match(prompt, /项目上下文/);
    assert.match(prompt, /本阶段当前内容/);
    assert.match(prompt, /加强冲突/);
  });
});

describe("object body coercion", () => {
  it("never turns nested script body into [object Object]", () => {
    assert.equal(coerceText({ text: "少年撑伞。" }), "少年撑伞。");
    assert.equal(String({ a: 1 }), "[object Object]");
    assert.notEqual(coerceText({ a: "雨夜", b: "巷口" }), "[object Object]");

    const merged = mergePatch(
      "script",
      { title: "旧", body: "旧正文", beats: [] },
      {
        title: "雨夜",
        body: { scenes: [{ title: "开场", text: "少年冲进雨幕。" }, { title: "巷口", text: "伞骨轻响。" }] },
        beats: [{ id: "b1", summary: { text: "冲刺" } }],
      },
    );
    assert.equal(merged.body.includes("[object Object]"), false);
    assert.match(merged.body, /少年冲进雨幕/);
    assert.match(merged.body, /伞骨轻响/);
    assert.equal(merged.beats[0].summary, "冲刺");

    const preview = formatPatchPreview("script", merged);
    assert.equal(preview.includes("[object Object]"), false);
    assert.match(preview, /少年冲进雨幕/);
  });
});

describe("comic refine API", () => {
  it("creates proposals, apply appends revision, approved refine returns 409", async () => {
    let n = 0;
    const fetchImpl = async (url) => {
      const href = String(url);
      if (href.includes("chat/completions")) {
        n += 1;
        const body =
          n === 1
            ? {
                summary: "加强开场",
                patch: {
                  title: "雨夜·改1",
                  body: "少年冲进雨幕。",
                  beats: [{ id: "b1", summary: "冲刺" }],
                },
              }
            : {
                summary: "再压短",
                patch: {
                  title: "雨夜·改2",
                  body: "冲进雨幕。",
                  beats: [{ id: "b1", summary: "冲刺" }],
                },
              };
        return jsonResponse({ choices: [{ message: { content: JSON.stringify(body) } }] });
      }
      return jsonResponse({ error: href }, 500);
    };

    const { router } = await makeRouter(fetchImpl);
    await withServer(router, async (base) => {
      const created = await fetch(`${base}/projects`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "雨夜", targetSeconds: 20 }),
      }).then((r) => r.json());
      const id = created.project.id;

      await fetch(`${base}/projects/${id}/stages/brief/approve`, { method: "POST" });
      // seed a script revision via human patch
      await fetch(`${base}/projects/${id}/script`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ body: "原稿：少年撑伞。" }),
      });

      const r1 = await fetch(`${base}/projects/${id}/stages/script/refine`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ preset: "conflict" }),
      });
      assert.equal(r1.status, 202);
      await router.whenIdle();
      await router.service.syncCompletedJobs();

      const r2 = await fetch(`${base}/projects/${id}/stages/script/refine`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: "再短一点" }),
      });
      assert.equal(r2.status, 202);
      await router.whenIdle();
      await router.service.syncCompletedJobs();

      const thread = await fetch(`${base}/projects/${id}/stages/script/thread`).then((r) => r.json());
      assert.equal(thread.thread.messages.filter((m) => m.role === "user").length, 2);
      const pending = thread.thread.proposals.filter((p) => p.status === "pending");
      assert.equal(pending.length, 2);

      const before = await fetch(`${base}/projects/${id}`).then((r) => r.json());
      const revBefore = before.script.revisions.length;

      const applied = await fetch(
        `${base}/projects/${id}/stages/script/proposals/${pending[0].id}/apply`,
        { method: "POST" },
      ).then((r) => r.json());
      assert.equal(applied.ok, true);
      assert.equal(applied.script.revisions.length, revBefore + 1);
      assert.equal(applied.script.revisions.at(-1).source, "refine");
      assert.match(applied.script.revisions.at(-1).body, /雨幕/);

      await fetch(`${base}/projects/${id}/stages/script/approve`, { method: "POST" });
      const blocked = await fetch(`${base}/projects/${id}/stages/script/refine`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: "再改" }),
      });
      assert.equal(blocked.status, 409);
      const body = await blocked.json();
      assert.equal(body.error, "stage_approved");
    });
  });

  it("applies refine when model returns nested body object without writing [object Object]", async () => {
    const fetchImpl = async (url) => {
      if (String(url).includes("chat/completions")) {
        return jsonResponse({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  summary: "改成分场",
                  patch: {
                    title: "雨夜",
                    body: {
                      scenes: [
                        { title: "巷口", text: "少年撑伞停步。" },
                        { title: "雨幕", text: "远处灯影晃动。" },
                      ],
                    },
                    beats: [{ id: "b1", summary: "停步" }],
                  },
                }),
              },
            },
          ],
        });
      }
      return jsonResponse({ error: "x" }, 500);
    };
    const { router } = await makeRouter(fetchImpl);
    await withServer(router, async (base) => {
      const created = await fetch(`${base}/projects`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "雨夜", targetSeconds: 20 }),
      }).then((r) => r.json());
      const id = created.project.id;
      await fetch(`${base}/projects/${id}/stages/brief/approve`, { method: "POST" });
      await fetch(`${base}/projects/${id}/script`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ body: "原稿" }),
      });
      await fetch(`${base}/projects/${id}/stages/script/refine`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: "分场写" }),
      });
      await router.whenIdle();
      await router.service.syncCompletedJobs();
      const thread = await fetch(`${base}/projects/${id}/stages/script/thread`).then((r) => r.json());
      assert.equal(thread.thread.proposals[0].preview.includes("[object Object]"), false);
      assert.match(thread.thread.proposals[0].preview, /少年撑伞/);
      const pid = thread.thread.proposals[0].id;
      const applied = await fetch(`${base}/projects/${id}/stages/script/proposals/${pid}/apply`, {
        method: "POST",
      }).then((r) => r.json());
      const body = applied.script.revisions.at(-1).body;
      assert.equal(body.includes("[object Object]"), false);
      assert.match(body, /少年撑伞停步/);
      assert.match(body, /远处灯影晃动/);
    });
  });

  it("discards proposal without changing script revision count", async () => {
    const fetchImpl = async (url) => {
      if (String(url).includes("chat/completions")) {
        return jsonResponse({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  summary: "x",
                  patch: { title: "T", body: "B", beats: [] },
                }),
              },
            },
          ],
        });
      }
      return jsonResponse({ error: "x" }, 500);
    };
    const { router } = await makeRouter(fetchImpl);
    await withServer(router, async (base) => {
      const created = await fetch(`${base}/projects`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "A", targetSeconds: 15 }),
      }).then((r) => r.json());
      const id = created.project.id;
      await fetch(`${base}/projects/${id}/stages/brief/approve`, { method: "POST" });
      await fetch(`${base}/projects/${id}/script`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ body: "hello" }),
      });
      await fetch(`${base}/projects/${id}/stages/script/refine`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: "改" }),
      });
      await router.whenIdle();
      await router.service.syncCompletedJobs();
      const thread = await fetch(`${base}/projects/${id}/stages/script/thread`).then((r) => r.json());
      const pid = thread.thread.proposals[0].id;
      const before = await fetch(`${base}/projects/${id}`).then((r) => r.json());
      await fetch(`${base}/projects/${id}/stages/script/proposals/${pid}/discard`, {
        method: "POST",
      });
      const after = await fetch(`${base}/projects/${id}`).then((r) => r.json());
      assert.equal(after.script.revisions.length, before.script.revisions.length);
      const t2 = await fetch(`${base}/projects/${id}/stages/script/thread`).then((r) => r.json());
      assert.equal(t2.thread.proposals[0].status, "discarded");
    });
  });
});
