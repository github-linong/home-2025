import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { createComicStore } from "../src/comic/store.js";
import { createComicService } from "../src/comic/service.js";
import { stagesAfterApprove } from "../src/comic/schema.js";

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

describe("shot continuity bridge", () => {
  it("uses previous clip last frame as next shot selectedFrame", async () => {
    const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "comic-cont-"));
    const store = createComicStore(dataDir);
    const service = createComicService({
      store,
      env: { DASHSCOPE_API_KEY: "test" },
      allowFixtureExport: true,
      extractFrameImpl: async (_videoAbs, outAbs) => {
        await fs.mkdir(path.dirname(outAbs), { recursive: true });
        await fs.writeFile(outAbs, TINY_PNG);
        return { buffer: TINY_PNG, mime: "image/png", bytes: TINY_PNG.length, path: outAbs };
      },
    });

    const created = await store.createProject({ title: "衔接", targetSeconds: 20 });
    const id = created.project.id;
    let stages = created.project.stages;
    for (const stage of ["brief", "script", "cast", "shots", "frames"]) {
      stages = stagesAfterApprove(stages, stage);
    }
    await store.updateProject(id, { stages });

    await store.saveShots(id, {
      currentRevisionId: "r1",
      revisions: [],
      shots: [
        {
          id: "shot-1",
          order: 1,
          narration: "",
          dialogue: [],
          visualPrompt: "a",
          durationHint: 4,
          selectedFrameId: null,
          selectedClipId: null,
          selectedVoiceIds: [],
        },
        {
          id: "shot-2",
          order: 2,
          narration: "",
          dialogue: [],
          visualPrompt: "b",
          durationHint: 4,
          selectedFrameId: null,
          selectedClipId: null,
          selectedVoiceIds: [],
        },
      ],
    });

    await fs.mkdir(service.jobStore.filesDir, { recursive: true });
    await fs.writeFile(path.join(service.jobStore.filesDir, "clip1.mp4"), Buffer.from("fake-mp4"));

    await service.jobStore.create({
      id: "33333333-3333-3333-3333-333333333331",
      kind: "video",
      model: "wan2.7-i2v",
      label: "t",
      prompt: "x",
      params: {},
      status: "succeeded",
      phase: "done",
      error: null,
      detail: null,
      text: null,
      files: [{ filename: "clip1.mp4", mime: "video/mp4", bytes: 8 }],
      taskId: null,
      artifactUrls: [],
      comic: {
        projectId: id,
        stage: "clips",
        shotId: "shot-1",
        autoSelect: true,
      },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    await service.syncCompletedJobs();

    const bundle = await store.getProject(id);
    const shot2 = bundle.shots.shots.find((s) => s.id === "shot-2");
    assert.ok(shot2.selectedFrameId, "shot-2 should get continuity keyframe");
    const frame = bundle.assets.find((a) => a.id === shot2.selectedFrameId);
    assert.equal(frame.role, "continuity");
    assert.equal(frame.fromShotId, "shot-1");
    assert.equal(frame.kind, "frame");
    const shot1 = bundle.shots.shots.find((s) => s.id === "shot-1");
    assert.ok(shot1.selectedClipId, "shot-1 clip auto-selected");
  });

  it("pullContinuityFromPrev selects extracted last frame for the next shot", async () => {
    const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "comic-pull-"));
    const store = createComicStore(dataDir);
    const service = createComicService({
      store,
      env: { DASHSCOPE_API_KEY: "test" },
      extractFrameImpl: async (_videoAbs, outAbs) => {
        await fs.mkdir(path.dirname(outAbs), { recursive: true });
        await fs.writeFile(outAbs, TINY_PNG);
        return { buffer: TINY_PNG, mime: "image/png", bytes: TINY_PNG.length, path: outAbs };
      },
    });

    const created = await store.createProject({ title: "pull", targetSeconds: 12 });
    const id = created.project.id;
    await store.writeFile(id, "c1.mp4", Buffer.from("vid"));
    const clip = await store.appendAsset(id, {
      id: "22222222-2222-2222-2222-222222222222",
      kind: "clip",
      shotId: "shot-1",
      path: "c1.mp4",
      mime: "video/mp4",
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
          visualPrompt: "a",
          durationHint: 3,
          selectedFrameId: null,
          selectedClipId: clip.asset.id,
          selectedVoiceIds: [],
        },
        {
          id: "shot-2",
          order: 2,
          narration: "",
          dialogue: [],
          visualPrompt: "b",
          durationHint: 3,
          selectedFrameId: null,
          selectedClipId: null,
          selectedVoiceIds: [],
        },
      ],
    });

    const result = await service.pullContinuityFromPrev(id, "shot-2");
    assert.equal(result.ok, true);
    assert.equal(result.asset.role, "continuity");
    const bundle = await store.getProject(id);
    assert.equal(bundle.shots.shots.find((s) => s.id === "shot-2").selectedFrameId, result.asset.id);
  });
});
