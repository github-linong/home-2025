import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import express from "express";
import {
  expandRefMentions,
  findModel,
  recommendedModel,
  sanitizeJobInput,
  sanitizeMedia,
} from "../src/demo/studio-catalog.js";
import { createStudioRouter } from "../src/demo/studio-routes.js";
import { createStudioStore } from "../src/demo/studio-store.js";
import { buildUpstream, normalizeAliyunUrl } from "../src/demo/studio-runner.js";

const ENV = { DASHSCOPE_API_KEY: "test-key" };
const TINY_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function jsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

async function withServer(router, fn) {
  const app = express();
  app.use(express.json());
  app.use("/api/demo/studio", router);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    await fn(`http://127.0.0.1:${port}/api/demo/studio`);
  } finally {
    router.close();
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
}

async function makeRouter(fetchImpl, extra = {}) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "studio-"));
  const router = createStudioRouter({
    env: ENV,
    fetchImpl,
    dataDir,
    pollIntervalMs: 0,
    ...extra,
  });
  return { router, dataDir };
}

describe("studio catalog", () => {
  it("defaults each kind to one recommended model", () => {
    for (const kind of ["text", "image", "video", "speech"]) {
      const picked = recommendedModel(kind);
      assert.equal(picked.recommended, true);
      assert.equal(picked.kind, kind);
    }
    assert.equal(recommendedModel("text").id, "qwen-max");
    assert.equal(recommendedModel("image").id, "wan2.7-image-pro");
    assert.equal(recommendedModel("video").id, "wan2.7-t2v");
    assert.equal(recommendedModel("speech").id, "cosyvoice-v3-plus");
  });

  it("turns watermark off unless the caller opts in", () => {
    const image = sanitizeJobInput("image", "wan2.7-image-pro", "一只猫", {});
    const video = sanitizeJobInput("video", "wan2.7-t2v", "海边", { watermark: true });
    const turbo = sanitizeJobInput("image", "z-image-turbo", "一只猫", { watermark: false });
    assert.equal(image.params.watermark, false);
    assert.equal(video.params.watermark, true);
    assert.equal(turbo.params.watermark, undefined);
    assert.equal(buildUpstream(image.model, image.prompt, image.params).body.parameters.watermark, false);
    assert.equal(buildUpstream(video.model, video.prompt, video.params).body.parameters.watermark, true);
    assert.equal(
      buildUpstream(turbo.model, turbo.prompt, turbo.params).body.parameters.watermark,
      undefined,
    );
  });

  it("rejects artifact hosts outside Aliyun", () => {
    assert.equal(
      normalizeAliyunUrl("http://dashscope-result-bj.oss-cn-beijing.aliyuncs.com/a.png"),
      "https://dashscope-result-bj.oss-cn-beijing.aliyuncs.com/a.png",
    );
    assert.equal(normalizeAliyunUrl("https://aliyuncs.com.evil.example/a.png"), null);
    assert.equal(normalizeAliyunUrl("https://evilaliyuncs.com/a.png"), null);
  });

  it("builds reference-image and image-edit request bodies", () => {
    const pro = findModel("image", "wan2.7-image-pro");
    const qwen = findModel("image", "qwen-image-2.0");
    const edit = findModel("image", "wan2.6-image");
    const i2v = findModel("video", "wan2.7-i2v");
    const r2v = findModel("video", "wan2.7-r2v-2026-06-12");

    const proBody = buildUpstream(pro, "按参考改", { size: "1024*1024", n: 1, watermark: false }, {
      images: [TINY_PNG],
    }).body;
    assert.deepEqual(proBody.input.reference_images, [TINY_PNG]);
    assert.equal(proBody.parameters.watermark, false);

    const qwenBody = buildUpstream(qwen, "改字", { size: "1024*1024", n: 1, watermark: false }, {
      images: [TINY_PNG],
    }).body;
    assert.deepEqual(qwenBody.input.image_urls, [TINY_PNG]);

    const editUp = buildUpstream(edit, "把猫改成狗", { size: "1024*1024", n: 1, watermark: false }, {
      images: [TINY_PNG],
    });
    assert.equal(Boolean(editUp.asyncTask), false);
    assert.equal(editUp.body.parameters.enable_interleave, false);
    assert.equal(editUp.body.parameters.n, 1);
    assert.equal(editUp.body.input.messages[0].content[1].image, TINY_PNG);

    const i2vBody = buildUpstream(
      i2v,
      "镜头推进",
      { resolution: "720P", duration: 5, watermark: false, prompt_extend: true },
      { images: [TINY_PNG] },
    ).body;
    assert.deepEqual(i2vBody.input.media, [{ type: "first_frame", url: TINY_PNG }]);
    assert.equal(i2vBody.parameters.ratio, undefined);
    assert.equal(i2vBody.parameters.watermark, false);

    const r2vBody = buildUpstream(
      r2v,
      "角色走路",
      { resolution: "720P", ratio: "16:9", duration: 5, watermark: false, prompt_extend: true },
      { images: [TINY_PNG, TINY_PNG] },
    ).body;
    assert.equal(r2vBody.input.media.length, 2);
    assert.equal(r2vBody.input.media[0].type, "reference_image");
    assert.equal(r2vBody.parameters.ratio, "16:9");

    assert.equal(sanitizeMedia(edit, {}).error, "invalid_media");
    assert.equal(sanitizeMedia(i2v, {}).error, "invalid_media");
    assert.equal(sanitizeMedia(pro, { images: [TINY_PNG] }).mediaCount.images, 1);
  });

  it("expands @ sugar into 图N for r2v prompts", () => {
    assert.equal(expandRefMentions("@1和@图2在@Image 3里"), "图1和图2在图3里");
    const sanitized = sanitizeJobInput(
      "video",
      "wan2.7-r2v-2026-06-12",
      "@1的女孩和@2的男孩对话",
      {},
    );
    assert.equal(sanitized.prompt, "图1的女孩和图2的男孩对话");
    assert.equal(findModel("video", "wan2.7-r2v-2026-06-12").refMention, true);
  });
});

describe("studio jobs", () => {
  it("returns 503 before any upstream call when the key is missing", async () => {
    let calls = 0;
    const { router, dataDir } = await makeRouter(async () => {
      calls += 1;
      return jsonResponse({});
    }, { env: {} });
    try {
      await withServer(router, async (url) => {
        const response = await fetch(`${url}/jobs`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind: "text", model: "qwen-flash", prompt: "你好" }),
        });
        assert.equal(response.status, 503);
        assert.equal(calls, 0);
      });
    } finally {
      await fs.rm(dataDir, { recursive: true, force: true });
    }
  });

  it("finishes a text job without holding the create request", async () => {
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const { router, dataDir } = await makeRouter(async (_url, init) => {
      const body = JSON.parse(init.body);
      assert.equal(body.model, "qwen-max");
      assert.equal(body.temperature, 0.3);
      await gate;
      return jsonResponse({ choices: [{ message: { content: "完成" } }] });
    });
    try {
      await withServer(router, async (url) => {
        const pending = fetch(`${url}/jobs`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            kind: "text",
            model: "qwen-max",
            prompt: "用一个词回答",
            params: { temperature: 0.3 },
          }),
        });
        const response = await pending;
        assert.equal(response.status, 202);
        const created = await response.json();
        assert.equal(created.job.status, "queued");
        release();
        await router.whenIdle();
        const listed = await (await fetch(`${url}/jobs`)).json();
        assert.equal(listed.jobs[0].status, "succeeded");
        assert.equal(listed.jobs[0].text, "完成");
      });
    } finally {
      release();
      await fs.rm(dataDir, { recursive: true, force: true });
    }
  });

  it("runs two video jobs at once and keeps the file after a new store opens", async () => {
    const submits = [];
    const bodies = [];
    let polls = 0;
    let clock = Date.now();
    const fetching = async (url, init) => {
      const href = String(url);
      if (init?.body) bodies.push(JSON.parse(init.body));
      if (href.includes("video-synthesis")) {
        submits.push(href);
        return jsonResponse({
          output: { task_id: `task-${submits.length}`, task_status: "PENDING" },
        });
      }
      if (href.includes("/tasks/")) {
        polls += 1;
        if (polls < 3) return jsonResponse({ output: { task_status: "RUNNING" } });
        const id = href.split("/").pop();
        return jsonResponse({
          output: {
            task_status: "SUCCEEDED",
            video_url: `https://dashscope-result-bj.oss-cn-beijing.aliyuncs.com/${id}.mp4`,
          },
        });
      }
      return new Response(Buffer.from(`bytes:${href}`), {
        status: 200,
        headers: { "content-type": "video/mp4" },
      });
    };
    const { router, dataDir } = await makeRouter(fetching, { now: () => clock });
    try {
      await withServer(router, async (url) => {
        const post = (prompt) =>
          fetch(`${url}/jobs`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ kind: "video", prompt, params: { duration: 5 } }),
          });
        const [first, second] = await Promise.all([post("海边甲"), post("海边乙")]);
        assert.equal(first.status, 202);
        assert.equal(second.status, 202);
        await router.whenIdle();
        assert.equal(submits.length, 2);
        assert.equal(bodies.every((body) => body.parameters.watermark === false), true);
        assert.equal(bodies[0].model, "wan2.7-t2v");

        clock += 9000;
        await router.kick();
        clock += 9000;
        await router.kick();
        const listed = await (await fetch(`${url}/jobs`)).json();
        assert.equal(listed.jobs.length, 2);
        assert.equal(listed.jobs.every((job) => job.status === "succeeded"), true);
        const file = await fetch(`${url}${listed.jobs[0].files[0].url.replace("/api/demo/studio", "")}`);
        assert.equal(file.status, 200);
        assert.match(file.headers.get("content-type"), /video\/mp4/);
        const bytes = Buffer.from(await file.arrayBuffer());
        assert.match(bytes.toString(), /^bytes:/);

        const reopened = createStudioStore(dataDir);
        const stored = await reopened.list();
        assert.equal(stored.length, 2);
        assert.equal(stored.every((job) => job.status === "succeeded"), true);
      });
    } finally {
      await fs.rm(dataDir, { recursive: true, force: true });
    }
  });

  it("rejects image edit without a source image before calling DashScope", async () => {
    let calls = 0;
    const { router, dataDir } = await makeRouter(async () => {
      calls += 1;
      return jsonResponse({});
    });
    try {
      await withServer(router, async (url) => {
        const response = await fetch(`${url}/jobs`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            kind: "image",
            model: "wan2.6-image",
            prompt: "把猫改成狗",
          }),
        });
        assert.equal(response.status, 400);
        const payload = await response.json();
        assert.equal(payload.error, "invalid_media");
        assert.match(payload.message, /原图/);
        assert.equal(calls, 0);
      });
    } finally {
      await fs.rm(dataDir, { recursive: true, force: true });
    }
  });

  it("keeps tiny data URLs for image jobs but OSS-uploads video refs", async () => {
    const bodies = [];
    const headers = [];
    const { router, dataDir } = await makeRouter(async (url, init) => {
      const href = String(url);
      if (href.includes("/uploads") && href.includes("getPolicy")) {
        return jsonResponse({
          data: {
            upload_host: "https://oss.example/upload",
            upload_dir: "dashscope-instant/test",
            oss_access_key_id: "ak",
            signature: "sig",
            policy: "pol",
            x_oss_object_acl: "private",
            x_oss_forbid_overwrite: "true",
          },
        });
      }
      if (href.includes("oss.example/upload")) {
        return new Response("", { status: 200 });
      }
      if (init?.method === "POST") {
        bodies.push(JSON.parse(init.body));
        headers.push(init.headers);
        if (href.includes("video-synthesis")) {
          return jsonResponse({
            output: { task_id: "task-i2v", task_status: "PENDING" },
          });
        }
        return jsonResponse({
          output: {
            choices: [
              {
                message: {
                  content: [{ image: "https://dashscope-result-bj.oss-cn-beijing.aliyuncs.com/out.png" }],
                },
              },
            ],
          },
        });
      }
      return new Response(Buffer.from("png"), {
        status: 200,
        headers: { "content-type": "image/png" },
      });
    });
    try {
      await withServer(router, async (url) => {
        const imageJob = await fetch(`${url}/jobs`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            kind: "image",
            model: "wan2.7-image-pro",
            prompt: "按参考生成",
            media: { images: [TINY_PNG] },
          }),
        });
        assert.equal(imageJob.status, 202);
        assert.equal((await imageJob.json()).job.mediaCount.images, 1);

        const editJob = await fetch(`${url}/jobs`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            kind: "image",
            model: "wan2.6-image",
            prompt: "改一下",
            media: { images: [TINY_PNG] },
          }),
        });
        assert.equal(editJob.status, 202);

        const videoJob = await fetch(`${url}/jobs`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            kind: "video",
            model: "wan2.7-i2v",
            prompt: "镜头推进",
            media: { images: [TINY_PNG] },
          }),
        });
        assert.equal(videoJob.status, 202);

        await router.whenIdle();
        const imageBody = bodies.find((body) => body.model === "wan2.7-image-pro");
        const editBody = bodies.find((body) => body.model === "wan2.6-image");
        const videoBody = bodies.find((body) => body.model === "wan2.7-i2v");
        assert.deepEqual(imageBody.input.reference_images, [TINY_PNG]);
        assert.equal(editBody.parameters.enable_interleave, false);
        assert.equal(editBody.input.messages[0].content[1].image, TINY_PNG);
        assert.match(videoBody.input.media[0].url, /^oss:\/\//);
        assert.equal(videoBody.input.media[0].type, "first_frame");
        assert.equal(videoBody.parameters.watermark, false);
        const videoHeaders = headers.find((_, index) => bodies[index]?.model === "wan2.7-i2v");
        assert.equal(videoHeaders["X-DashScope-OssResourceResolve"], "enable");

        const listed = await (await fetch(`${url}/jobs`)).json();
        const stored = listed.jobs.find((job) => job.model === "wan2.7-image-pro");
        assert.equal(stored.mediaCount.images, 1);
        assert.equal(stored.media, undefined);
      });
    } finally {
      await fs.rm(dataDir, { recursive: true, force: true });
    }
  });

  it("downloads a synchronous image and deletes it with the job", async () => {
    const { router, dataDir } = await makeRouter(async (url, init) => {
      if (init?.method === "POST") {
        const body = JSON.parse(init.body);
        assert.equal(body.parameters.watermark, false);
        assert.equal(body.model, "qwen-image-2.0");
        return jsonResponse({
          output: {
            choices: [
              {
                message: {
                  content: [{ image: "https://dashscope-result-bj.oss-cn-beijing.aliyuncs.com/cat.png" }],
                },
              },
            ],
          },
        });
      }
      return new Response(Buffer.from("png"), {
        status: 200,
        headers: { "content-type": "image/png" },
      });
    });
    try {
      await withServer(router, async (url) => {
        const created = await fetch(`${url}/jobs`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind: "image", model: "qwen-image-2.0", prompt: "一只猫" }),
        });
        assert.equal(created.status, 202);
        await router.whenIdle();
        const job = (await (await fetch(`${url}/jobs`)).json()).jobs[0];
        assert.equal(job.status, "succeeded");
        const fileUrl = `${url}/jobs/${job.id}/file/0`;
        const file = await fetch(fileUrl);
        assert.equal(await file.text(), "png");
        const removed = await fetch(`${url}/jobs/${job.id}`, { method: "DELETE" });
        assert.equal(removed.status, 200);
        assert.equal((await fetch(fileUrl)).status, 404);
      });
    } finally {
      await fs.rm(dataDir, { recursive: true, force: true });
    }
  });
});
