import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import express from "express";
import {
  canGenerate,
  initialStages,
  parseScriptPayload,
  readinessForApprove,
  stagesAfterApprove,
  stagesAfterReject,
} from "../src/comic/schema.js";
import { createComicRouter } from "../src/comic/routes.js";
import { createComicStore } from "../src/comic/store.js";

const ENV = { DASHSCOPE_API_KEY: "test-key" };
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
function jsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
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

async function makeRouter(fetchImpl, extra = {}) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "comic-"));
  const router = createComicRouter({
    env: ENV,
    fetchImpl,
    dataDir,
    pollIntervalMs: 0,
    autostart: false,
    allowFixtureExport: true,
    ...extra,
  });
  return { router, dataDir };
}

function chatFetch(text) {
  return async (url, init) => {
    const href = String(url);
    if (href.includes("chat/completions")) {
      return jsonResponse({
        choices: [{ message: { content: text } }],
      });
    }
    if (href.includes("image-generation") || href.includes("multimodal-generation")) {
      return jsonResponse(
        {
          output: {
            task_id: "img-task",
            task_status: "SUCCEEDED",
            results: [{ url: "https://dashscope-result-bj.oss-cn-beijing.aliyuncs.com/a.png" }],
          },
        },
        200,
        { "content-type": "application/json" },
      );
    }
    if (href.includes("video-synthesis")) {
      return jsonResponse({
        output: {
          task_id: "vid-task",
          task_status: "SUCCEEDED",
          video_url: "https://dashscope-result-bj.oss-cn-beijing.aliyuncs.com/a.mp4",
        },
      });
    }
    if (href.includes("SpeechSynthesizer") || href.includes("audio/tts")) {
      return jsonResponse({
        output: { audio: { url: "https://dashscope-result-bj.oss-cn-beijing.aliyuncs.com/a.wav" } },
      });
    }
    if (href.includes("aliyuncs.com") && (!init || init.method === "GET" || !init.method)) {
      const isVideo = href.endsWith(".mp4");
      const isAudio = href.endsWith(".wav");
      return new Response(isVideo || isAudio ? Buffer.from("media") : TINY_PNG, {
        status: 200,
        headers: {
          "content-type": isVideo ? "video/mp4" : isAudio ? "audio/wav" : "image/png",
        },
      });
    }
    if (href.includes("/tasks/")) {
      return jsonResponse({ output: { task_status: "SUCCEEDED", results: [{ url: href }] } });
    }
    return jsonResponse({ error: `unexpected ${href}` }, 500);
  };
}

describe("comic schema gates", () => {
  it("blocks generate until previous stage is approved", () => {
    const stages = initialStages();
    assert.equal(canGenerate(stages, "script").error, "prev_not_approved");
    const afterBrief = stagesAfterApprove(stages, "brief");
    assert.equal(afterBrief.script.status, "draft");
    assert.equal(canGenerate(afterBrief, "script").ok, true);
    assert.equal(canGenerate(afterBrief, "cast").error, "prev_not_approved");
    const afterScript = stagesAfterApprove(afterBrief, "script");
    assert.equal(canGenerate(afterScript, "cast").ok, true);
  });

  it("unlocks frames and clips together after shots approve for per-shot continuity", () => {
    let stages = initialStages();
    for (const stage of ["brief", "script", "cast", "shots"]) {
      stages = stagesAfterApprove(stages, stage);
    }
    assert.equal(stages.frames.status, "draft");
    assert.equal(stages.clips.status, "draft");
    assert.equal(canGenerate(stages, "frames").ok, true);
    assert.equal(canGenerate(stages, "clips").ok, true);
  });

  it("reject marks following stages stale without clearing structure", () => {
    let stages = initialStages();
    stages = stagesAfterApprove(stages, "brief");
    stages = stagesAfterApprove(stages, "script");
    stages = stagesAfterApprove(stages, "cast");
    stages = stagesAfterReject(stages, "script");
    assert.equal(stages.script.status, "draft");
    assert.equal(stages.cast.status, "stale");
    assert.equal(stages.shots.status, "stale");
    assert.equal(stages.brief.status, "approved");
  });

  it("approve frames requires every shot selectedFrameId", () => {
    const readiness = readinessForApprove("frames", {
      shots: { shots: [{ id: "s1", selectedFrameId: null }, { id: "s2", selectedFrameId: "a" }] },
    });
    assert.equal(readiness.ok, false);
    assert.deepEqual(readiness.missing, ["s1"]);
  });

  it("approve cast requires selected 定妆 refs by default", () => {
    const blocked = readinessForApprove("cast", {
      cast: { characters: [{ id: "c1", name: "少年", selectedRefIds: [] }] },
    });
    assert.equal(blocked.ok, false);
    assert.deepEqual(blocked.missing, ["c1"]);
    const ok = readinessForApprove("cast", {
      cast: { characters: [{ id: "c1", name: "少年", selectedRefIds: ["ref-1"] }] },
    });
    assert.equal(ok.ok, true);
    const bypass = readinessForApprove("cast", {
      cast: { characters: [{ id: "c1", name: "少年", selectedRefIds: [] }] },
      requireCastRefs: false,
    });
    assert.equal(bypass.ok, true);
  });

  it("parses fenced script JSON", () => {
    const parsed = parseScriptPayload(
      '```json\n{"title":"雨夜","script":"旁白","beats":[{"id":"b1","summary":"开场"}]}\n```',
    );
    assert.equal(parsed.title, "雨夜");
    assert.equal(parsed.beats[0].id, "b1");
  });
});

describe("comic projects and gates", () => {
  it("creates a project and refuses cast generate before script approve", async () => {
    const { router } = await makeRouter(chatFetch("{}"));
    await withServer(router, async (base) => {
      const created = await fetch(`${base}/projects`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "雨夜短剧", logline: "少年遇伞", targetSeconds: 20 }),
      }).then((r) => r.json());
      assert.equal(created.ok, true);
      assert.equal(created.project.aspectRatio, "9:16");
      assert.equal(created.project.stages.brief.status, "draft");

      const blocked = await fetch(`${base}/projects/${created.project.id}/stages/cast/generate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      assert.equal(blocked.status, 409);
      const body = await blocked.json();
      assert.equal(body.error, "prev_not_approved");
    });
  });

  it("runs script generate → approve unlocks cast; reject keeps assets", async () => {
    const scriptJson = JSON.stringify({
      title: "雨夜",
      script: "少年撑伞走过巷口。",
      beats: [{ id: "b1", summary: "巷口相遇" }],
    });
    const { router, dataDir } = await makeRouter(chatFetch(scriptJson));
    await withServer(router, async (base) => {
      const created = await fetch(`${base}/projects`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "雨夜短剧", targetSeconds: 20 }),
      }).then((r) => r.json());
      const id = created.project.id;

      await fetch(`${base}/projects/${id}/stages/brief/approve`, { method: "POST" }).then((r) =>
        r.json(),
      );

      const gen = await fetch(`${base}/projects/${id}/stages/script/generate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      assert.equal(gen.status, 202);
      await router.whenIdle();
      await router.service.syncCompletedJobs();

      const after = await fetch(`${base}/projects/${id}`).then((r) => r.json());
      assert.ok(after.script.currentRevisionId);
      assert.equal(after.script.revisions.length, 1);
      assert.equal(after.project.stages.script.status, "reviewing");

      const approved = await fetch(`${base}/projects/${id}/stages/script/approve`, {
        method: "POST",
      }).then((r) => r.json());
      assert.equal(approved.project.stages.script.status, "approved");
      assert.equal(approved.project.stages.cast.status, "draft");

      // Append a fake asset, reject script — asset file must remain
      const store = createComicStore(dataDir);
      await store.writeFile(id, "keep.png", TINY_PNG);
      await store.appendAsset(id, {
        id: "11111111-1111-1111-1111-111111111111",
        kind: "ref",
        path: "keep.png",
        mime: "image/png",
      });
      await fetch(`${base}/projects/${id}/stages/script/reject`, { method: "POST" });
      const rejected = await fetch(`${base}/projects/${id}`).then((r) => r.json());
      assert.equal(rejected.project.stages.script.status, "draft");
      assert.equal(rejected.project.stages.cast.status, "stale");
      assert.equal(rejected.assets.length, 1);
      const file = await fs.readFile(path.join(dataDir, id, "files", "keep.png"));
      assert.equal(file.length, TINY_PNG.length);
    });
  });

  it("keeps multiple frame candidates and allows reselect", async () => {
    const scriptJson = JSON.stringify({
      title: "A",
      script: "s",
      beats: [{ id: "b1", summary: "b" }],
    });
    const shotsJson = JSON.stringify({
      shots: [
        {
          id: "shot-1",
          order: 1,
          narration: "开场",
          dialogue: [],
          visualPrompt: "rain alley",
          durationHint: 4,
        },
      ],
    });
    let call = 0;
    const fetchImpl = async (url, init) => {
      const href = String(url);
      if (href.includes("chat/completions")) {
        call += 1;
        const text = call === 1 ? scriptJson : call === 2 ? JSON.stringify({ characters: [{ id: "c1", name: "少年", visualPrompt: "boy" }] }) : shotsJson;
        return jsonResponse({ choices: [{ message: { content: text } }] });
      }
      return chatFetch("x")(url, init);
    };
    const { router } = await makeRouter(fetchImpl);
    await withServer(router, async (base) => {
      const created = await fetch(`${base}/projects`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "候选", targetSeconds: 15 }),
      }).then((r) => r.json());
      const id = created.project.id;

      await fetch(`${base}/projects/${id}/stages/brief/approve`, { method: "POST" });
      await fetch(`${base}/projects/${id}/stages/script/generate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      await router.whenIdle();
      await router.service.syncCompletedJobs();
      await fetch(`${base}/projects/${id}/stages/script/approve`, { method: "POST" });

      await fetch(`${base}/projects/${id}/stages/cast/generate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      await router.whenIdle();
      await router.service.syncCompletedJobs();
      // 定妆图 + auto-select before cast approve (identity lock for frames)
      const castImgs = await fetch(`${base}/projects/${id}/stages/cast/generate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ imagesOnly: true }),
      });
      assert.equal(castImgs.status, 202, await castImgs.text());
      await router.whenIdle();
      await router.service.syncCompletedJobs();
      const castOk = await fetch(`${base}/projects/${id}/stages/cast/approve`, { method: "POST" });
      assert.equal(castOk.status, 200, await castOk.text());

      await fetch(`${base}/projects/${id}/stages/shots/generate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      await router.whenIdle();
      await router.service.syncCompletedJobs();
      await fetch(`${base}/projects/${id}/stages/shots/approve`, { method: "POST" });

      for (let i = 0; i < 3; i += 1) {
        // After first frames succeed stage becomes reviewing; reject to allow regenerate
        if (i > 0) {
          await fetch(`${base}/projects/${id}/stages/frames/reject`, { method: "POST" });
        }
        const gen = await fetch(`${base}/projects/${id}/stages/frames/generate`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{}",
        });
        assert.equal(gen.status, 202, await gen.text());
        await router.whenIdle();
        await router.service.syncCompletedJobs();
      }

      const after = await fetch(`${base}/projects/${id}`).then((r) => r.json());
      const frames = after.assets.filter((a) => a.kind === "frame");
      assert.equal(frames.length, 3);
      const first = frames[0].id;
      const last = frames[2].id;
      await fetch(`${base}/projects/${id}/select`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ shotId: "shot-1", kind: "frame", assetId: first }),
      });
      let proj = await fetch(`${base}/projects/${id}`).then((r) => r.json());
      assert.equal(proj.shots.shots[0].selectedFrameId, first);
      await fetch(`${base}/projects/${id}/select`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ shotId: "shot-1", kind: "frame", assetId: last }),
      });
      proj = await fetch(`${base}/projects/${id}`).then((r) => r.json());
      assert.equal(proj.shots.shots[0].selectedFrameId, last);
      assert.equal(proj.assets.filter((a) => a.kind === "frame").length, 3);
    });
  });

  it("exports fixture mp4 into append-only assets after voice approve", async () => {
    const { router, dataDir } = await makeRouter(chatFetch("{}"), { allowFixtureExport: true });
    await withServer(router, async (base) => {
      const created = await fetch(`${base}/projects`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "导出", targetSeconds: 12 }),
      }).then((r) => r.json());
      const id = created.project.id;
      const store = createComicStore(dataDir);

      // Manually advance stages and seed clip/voice selections
      let bundle = await store.getProject(id);
      let stages = stagesAfterApprove(bundle.project.stages, "brief");
      for (const stage of ["script", "cast", "shots", "frames", "clips", "voice"]) {
        stages = stagesAfterApprove(stages, stage);
      }
      await store.updateProject(id, { stages });

      await store.writeFile(id, "clip.mp4", Buffer.from("fake-video"));
      await store.writeFile(id, "voice.wav", Buffer.from("fake-audio"));
      const clipAsset = await store.appendAsset(id, {
        id: "22222222-2222-2222-2222-222222222222",
        kind: "clip",
        shotId: "shot-1",
        path: "clip.mp4",
        mime: "video/mp4",
      });
      const voiceAsset = await store.appendAsset(id, {
        id: "33333333-3333-3333-3333-333333333333",
        kind: "voice",
        shotId: "shot-1",
        path: "voice.wav",
        mime: "audio/wav",
      });
      await store.saveShots(id, {
        currentRevisionId: "r1",
        revisions: [],
        shots: [
          {
            id: "shot-1",
            order: 1,
            narration: "",
            dialogue: [],
            visualPrompt: "x",
            durationHint: 4,
            selectedFrameId: null,
            selectedClipId: clipAsset.asset.id,
            selectedVoiceIds: [voiceAsset.asset.id],
          },
        ],
      });

      const exported = await fetch(`${base}/projects/${id}/export`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ fixture: true }),
      }).then((r) => r.json());
      assert.equal(exported.ok, true, JSON.stringify(exported));
      assert.equal(exported.asset.kind, "export");

      const again = await fetch(`${base}/projects/${id}/export`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ fixture: true }),
      }).then((r) => r.json());
      assert.equal(again.ok, true);
      const proj = await fetch(`${base}/projects/${id}`).then((r) => r.json());
      assert.equal(proj.assets.filter((a) => a.kind === "export").length, 2);
    });
  });

  it("does not write into studio data directories", async () => {
    const { router, dataDir } = await makeRouter(chatFetch("{}"));
    assert.ok(dataDir.includes("comic-") || dataDir.includes("comic"));
    assert.equal(dataDir.includes(`${path.sep}studio`), false);
    router.close();
  });
});

describe("comic studio isolation note", () => {
  it("api base is /api/comic not demo/studio", async () => {
    const { router } = await makeRouter(chatFetch("{}"));
    await withServer(router, async (base) => {
      assert.match(base, /\/api\/comic$/);
      const health = await fetch(`${base}/health`).then((r) => r.json());
      assert.equal(health.service, "comic-studio");
    });
  });
});
