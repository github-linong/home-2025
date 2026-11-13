import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  mediaNeedsOssUpload,
  parseDataUrl,
  resolveMediaUrl,
  validateVideoMedia,
} from "../src/demo/dashscope-upload.js";

describe("dashscope-upload helpers", () => {
  it("parseDataUrl decodes image payload", () => {
    const png1x1 =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const parsed = parseDataUrl(png1x1);
    assert.equal(parsed.mime, "image/png");
    assert.equal(parsed.ext, "png");
    assert.ok(parsed.buffer.length > 0);
  });

  it("mediaNeedsOssUpload flags video/audio data URLs", () => {
    assert.equal(mediaNeedsOssUpload("https://example.com/a.mp4"), false);
    assert.equal(mediaNeedsOssUpload("data:video/mp4;base64,AAAA"), true);
    assert.equal(mediaNeedsOssUpload("data:audio/mpeg;base64,AAAA"), true);
    assert.equal(
      mediaNeedsOssUpload(
        "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      ),
      false,
    );
  });

  it("forceOss uploads tiny image data URLs", async () => {
    const png1x1 =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const calls = [];
    const fetchImpl = async (url, init) => {
      calls.push({ url: String(url), method: init?.method || "GET" });
      if (String(url).includes("getPolicy")) {
        return new Response(
          JSON.stringify({
            data: {
              upload_host: "https://oss.example/upload",
              upload_dir: "dashscope-instant/test",
              oss_access_key_id: "ak",
              signature: "sig",
              policy: "pol",
              x_oss_object_acl: "private",
              x_oss_forbid_overwrite: "true",
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("", { status: 200 });
    };
    const kept = await resolveMediaUrl(png1x1, {
      apiKey: "k",
      modelId: "wan2.7-i2v",
      fetchImpl,
    });
    assert.equal(kept.usedOss, false);
    assert.equal(kept.url, png1x1);
    const forced = await resolveMediaUrl(png1x1, {
      apiKey: "k",
      modelId: "wan2.7-i2v",
      fetchImpl,
      forceOss: true,
    });
    assert.equal(forced.usedOss, true);
    assert.match(forced.url, /^oss:\/\/dashscope-instant\/test\//);
    assert.equal(calls.some((item) => item.url.includes("getPolicy")), true);
  });

  it("validateVideoMedia requires first frame for i2v", () => {
    const cfg = { type: "i2v", mediaStyle: "media", supportsLastFrame: true };
    assert.equal(validateVideoMedia(cfg, { imgUrl: null }), "图生视频需要上传首帧参考图");
    assert.equal(
      validateVideoMedia(cfg, { lastFrameUrl: "data:image/png;base64,x", imgUrl: null }),
      "图生视频需要上传首帧参考图",
    );
    assert.equal(validateVideoMedia(cfg, { imgUrl: "data:image/png;base64,x" }), null);
  });
});
