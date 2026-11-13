/**
 * Assemble selected shot clips (+ optional voice) into a vertical mp4 via ffmpeg.
 */
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";

function run(cmd, args, { cwd } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve({ stderr });
      else reject(new Error(`ffmpeg failed (${code}): ${stderr.slice(-800)}`));
    });
  });
}

export async function whichFfmpeg(execFile = "ffmpeg") {
  try {
    await run(execFile, ["-version"]);
    return execFile;
  } catch {
    return null;
  }
}

async function readExtractedPng(outAbs) {
  try {
    const buffer = await fs.readFile(outAbs);
    if (!buffer.length) throw new Error("extracted frame is empty");
    return { path: outAbs, buffer, mime: "image/png", bytes: buffer.length };
  } catch (error) {
    if (error?.code === "ENOENT") {
      throw new Error("ffmpeg reported success but wrote no frame file");
    }
    throw error;
  }
}

/**
 * Extract a near-end frame of a video as PNG (for shot-to-shot continuity).
 * `-sseof -0.05` often yields 0 frames (exit 0, no file) on these clips; use -1/-3s.
 */
export async function extractVideoLastFrame(videoAbs, outAbs, { ffmpeg = "ffmpeg" } = {}) {
  await fs.mkdir(path.dirname(outAbs), { recursive: true });
  const attempts = [
    ["-y", "-sseof", "-1", "-i", videoAbs, "-update", "1", "-frames:v", "1", outAbs],
    ["-y", "-sseof", "-3", "-i", videoAbs, "-update", "1", "-frames:v", "1", outAbs],
    // Last resort: first frame, better than blocking the continuity pipeline.
    ["-y", "-i", videoAbs, "-update", "1", "-frames:v", "1", outAbs],
  ];
  let lastError = null;
  for (const args of attempts) {
    try {
      await fs.rm(outAbs, { force: true });
      await run(ffmpeg, args);
      return await readExtractedPng(outAbs);
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(
    `failed to extract last frame: ${String(lastError?.message || lastError).slice(0, 300)}`,
  );
}

/**
 * @param {object} opts
 * @param {{ abs: string, durationHint?: number }[]} opts.clips
 * @param {{ abs: string }[]} [opts.voices]
 * @param {string} opts.outPath
 * @param {string} [opts.workDir]
 * @param {string} [opts.ffmpeg]
 */
export async function assembleVerticalMp4({
  clips,
  voices = [],
  outPath,
  workDir,
  ffmpeg = "ffmpeg",
}) {
  if (!clips?.length) throw new Error("no clips to assemble");
  const dir = workDir || path.dirname(outPath);
  await fs.mkdir(dir, { recursive: true });
  const listFile = path.join(dir, `concat-${randomUUID()}.txt`);
  const lines = clips.map((clip) => `file '${clip.abs.replace(/'/g, `'\\''`)}'`);
  await fs.writeFile(listFile, `${lines.join("\n")}\n`);

  const videoOnly = path.join(dir, `video-${randomUUID()}.mp4`);
  await run(ffmpeg, [
    "-y",
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    listFile,
    "-vf",
    "scale=720:1280:force_original_aspect_ratio=decrease,pad=720:1280:(ow-iw)/2:(oh-ih)/2,setsar=1",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-an",
    videoOnly,
  ]);

  if (!voices.length) {
    await fs.rename(videoOnly, outPath);
    await fs.rm(listFile, { force: true });
    return { outPath, hasAudio: false };
  }

  const voiceList = path.join(dir, `voices-${randomUUID()}.txt`);
  await fs.writeFile(
    voiceList,
    `${voices.map((v) => `file '${v.abs.replace(/'/g, `'\\''`)}'`).join("\n")}\n`,
  );
  const audioOnly = path.join(dir, `audio-${randomUUID()}.wav`);
  await run(ffmpeg, ["-y", "-f", "concat", "-safe", "0", "-i", voiceList, "-c", "copy", audioOnly]);

  await run(ffmpeg, [
    "-y",
    "-i",
    videoOnly,
    "-i",
    audioOnly,
    "-c:v",
    "copy",
    "-c:a",
    "aac",
    "-shortest",
    outPath,
  ]);

  await Promise.all([
    fs.rm(listFile, { force: true }),
    fs.rm(voiceList, { force: true }),
    fs.rm(videoOnly, { force: true }),
    fs.rm(audioOnly, { force: true }),
  ]);
  return { outPath, hasAudio: true };
}

/** Minimal valid-ish mp4 for tests when ffmpeg is unavailable. */
export function tinyMp4Fixture() {
  // ftyp + free box stub; enough for file existence / download tests.
  return Buffer.from(
    "00000018667479706d703431000000006d7034310000000866726565",
    "hex",
  );
}
