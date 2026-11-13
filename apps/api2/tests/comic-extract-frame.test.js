import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { extractVideoLastFrame, whichFfmpeg } from "../src/comic/export.js";

describe("extractVideoLastFrame", () => {
  it("writes a PNG near the end of a real clip when ffmpeg is available", async () => {
    const ffmpeg = (await whichFfmpeg("/opt/homebrew/bin/ffmpeg")) || (await whichFfmpeg("ffmpeg"));
    if (!ffmpeg) return;

    const work = await fs.mkdtemp(path.join(os.tmpdir(), "comic-ext-"));
    const src = path.join(work, "src.mp4");
    const out = path.join(work, "last.png");
    // 1s color clip — long enough that -sseof -0.05 would historically fail on some builds
    const { spawn } = await import("node:child_process");
    await new Promise((resolve, reject) => {
      const child = spawn(
        ffmpeg,
        ["-y", "-f", "lavfi", "-i", "color=c=red:s=320x560:d=1", "-pix_fmt", "yuv420p", src],
        { stdio: ["ignore", "ignore", "pipe"] },
      );
      let err = "";
      child.stderr.on("data", (c) => {
        err += c;
      });
      child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(err.slice(-400)))));
    });

    const result = await extractVideoLastFrame(src, out, { ffmpeg });
    assert.ok(result.bytes > 100);
    const st = await fs.stat(out);
    assert.ok(st.size > 100);
  });
});
