/**
 * Comic studio stage machine and document shapes.
 * Assets and text revisions are append-only; selection is pointer-only.
 */

export const STAGES = [
  "brief",
  "script",
  "cast",
  "shots",
  "frames",
  "clips",
  "voice",
  "edit",
];

/**
 * Stage that must be approved before `stage` can generate.
 * Note: clips depends on shots (not frames) so 关键帧/镜头 can interleave per shot
 * (frame N → clip N → frame N+1). Confirming clips still requires frames approved.
 */
export const PREV_STAGE = {
  brief: null,
  script: "brief",
  cast: "script",
  shots: "cast",
  frames: "shots",
  clips: "shots",
  voice: "clips",
  edit: "voice",
};

export const STAGE_STATUSES = [
  "locked",
  "draft",
  "running",
  "reviewing",
  "approved",
  "stale",
];

export const ASSET_KINDS = ["ref", "frame", "clip", "voice", "export"];

export const DEFAULT_MODELS = {
  script: "qwen-max",
  cast: "wan2.7-image-pro",
  frames: "wan2.7-image-pro",
  clips: "wan2.7-i2v",
  voice: "cosyvoice-v3-plus",
};

export function isoNow() {
  return new Date().toISOString();
}

export function emptyStageState(status = "locked") {
  return { status, approvedAt: null, note: null };
}

export function initialStages() {
  return {
    brief: emptyStageState("draft"),
    script: emptyStageState("locked"),
    cast: emptyStageState("locked"),
    shots: emptyStageState("locked"),
    frames: emptyStageState("locked"),
    clips: emptyStageState("locked"),
    voice: emptyStageState("locked"),
    edit: emptyStageState("locked"),
  };
}

export function createProjectRecord({
  id,
  title,
  logline = "",
  stylePrompt = "",
  targetSeconds = 30,
  createdAt = isoNow(),
}) {
  const safeTitle = String(title || "").trim().slice(0, 120);
  if (!safeTitle) {
    return { error: "invalid_title", message: "title is required" };
  }
  const seconds = Number(targetSeconds);
  if (!Number.isFinite(seconds) || seconds < 5 || seconds > 180) {
    return { error: "invalid_duration", message: "targetSeconds must be 5–180" };
  }
  return {
    project: {
      id,
      title: safeTitle,
      logline: String(logline || "").trim().slice(0, 2000),
      stylePrompt: String(stylePrompt || "").trim().slice(0, 2000),
      aspectRatio: "9:16",
      targetSeconds: Math.round(seconds),
      stages: initialStages(),
      createdAt,
      updatedAt: createdAt,
    },
  };
}

export function emptyBriefDoc() {
  return { currentRevisionId: null, revisions: [] };
}

export function emptyScriptDoc() {
  return { currentRevisionId: null, revisions: [] };
}

export function emptyCastDoc() {
  return { characters: [], currentRevisionId: null, revisions: [] };
}

export function emptyShotsDoc() {
  return { shots: [], currentRevisionId: null, revisions: [] };
}

export function emptyTimelineDoc() {
  return { shotIds: [], exportAssetIds: [], updatedAt: null };
}

const STAGE_LABEL = {
  brief: "立项",
  script: "剧本",
  cast: "角色",
  shots: "分镜",
  frames: "关键帧",
  clips: "镜头",
  voice: "配音",
  edit: "成片",
};

export function stageLabel(stage) {
  return STAGE_LABEL[stage] || stage;
}

export function canGenerate(stages, stage) {
  if (!STAGES.includes(stage) || stage === "brief") {
    return { ok: false, error: "invalid_stage", message: "cannot generate this stage" };
  }
  const current = stages?.[stage];
  if (!current) return { ok: false, error: "invalid_stage", message: "unknown stage" };
  const prev = PREV_STAGE[stage];
  if (prev) {
    const prevState = stages[prev];
    if (!prevState || prevState.status !== "approved") {
      return {
        ok: false,
        error: "prev_not_approved",
        message: `请先确认「${stageLabel(prev)}」，再生成「${stageLabel(stage)}」`,
      };
    }
  }
  if (current.status === "locked") {
    return { ok: false, error: "stage_locked", message: `「${stageLabel(stage)}」尚未解锁` };
  }
  if (current.status === "approved") {
    return {
      ok: false,
      error: "stage_approved",
      message: `「${stageLabel(stage)}」已确认；若要重做请先打回`,
    };
  }
  if (current.status === "running") {
    return { ok: false, error: "stage_running", message: `「${stageLabel(stage)}」正在生成中` };
  }
  return { ok: true };
}

export function canApprove(stages, stage, readiness) {
  if (!STAGES.includes(stage)) {
    return { ok: false, error: "invalid_stage", message: "unknown stage" };
  }
  const current = stages?.[stage];
  if (!current) return { ok: false, error: "invalid_stage", message: "unknown stage" };
  if (current.status === "locked") {
    return { ok: false, error: "stage_locked", message: `「${stageLabel(stage)}」尚未解锁` };
  }
  if (current.status === "approved") {
    return { ok: false, error: "already_approved", message: `「${stageLabel(stage)}」已确认` };
  }
  if (current.status === "running") {
    return { ok: false, error: "stage_running", message: "请等待生成完成" };
  }
  // Final confirm stays ordered: clips confirm only after frames confirm.
  if (stage === "clips" && stages.frames?.status !== "approved") {
    return {
      ok: false,
      error: "prev_not_approved",
      message: "镜头可以先逐镜生成；整段确认前请先确认「关键帧」",
    };
  }
  if (readiness && !readiness.ok) {
    return readiness;
  }
  return { ok: true };
}

/**
 * After approving `stage`, unlock the next stage (draft) if it was locked/stale.
 * Approving shots also unlocks clips in parallel with frames (per-shot continuity).
 */
export function stagesAfterApprove(stages, stage, approvedAt = isoNow()) {
  const next = { ...stages };
  for (const key of STAGES) {
    next[key] = { ...stages[key] };
  }
  next[stage] = { status: "approved", approvedAt, note: stages[stage]?.note || null };
  const idx = STAGES.indexOf(stage);
  const following = STAGES[idx + 1];
  if (following) {
    const follow = next[following];
    if (follow.status === "locked" || follow.status === "stale") {
      next[following] = { status: "draft", approvedAt: null, note: null };
    }
  }
  if (stage === "shots") {
    for (const key of ["frames", "clips"]) {
      if (next[key].status === "locked" || next[key].status === "stale") {
        next[key] = { status: "draft", approvedAt: null, note: null };
      }
    }
  }
  return next;
}

/**
 * Reject `stage`: mark it and all following stages stale (keep assets).
 * Target stage becomes draft so regenerate is allowed.
 */
export function stagesAfterReject(stages, stage) {
  const idx = STAGES.indexOf(stage);
  if (idx < 0) return stages;
  const next = {};
  for (let i = 0; i < STAGES.length; i += 1) {
    const key = STAGES[i];
    if (i < idx) {
      next[key] = { ...stages[key] };
    } else if (i === idx) {
      next[key] = { status: "draft", approvedAt: null, note: stages[key]?.note || null };
    } else {
      next[key] = { status: "stale", approvedAt: null, note: stages[key]?.note || null };
    }
  }
  return next;
}

/**
 * Coerce model output into plain text. Never returns "[object Object]".
 */
export function coerceText(value, { max = 20000 } = {}) {
  if (value == null) return "";
  if (typeof value === "string") return value.trim().slice(0, max);
  if (typeof value === "number" || typeof value === "boolean") return String(value).slice(0, max);
  if (Array.isArray(value)) {
    return value
      .map((item) => coerceText(item, { max }))
      .filter(Boolean)
      .join("\n")
      .slice(0, max);
  }
  if (typeof value === "object") {
    if (typeof value.text === "string") return value.text.trim().slice(0, max);
    if (typeof value.content === "string") return value.content.trim().slice(0, max);
    if (typeof value.body === "string") return value.body.trim().slice(0, max);
    if (typeof value.summary === "string") return value.summary.trim().slice(0, max);
    if (Array.isArray(value.paragraphs)) return coerceText(value.paragraphs, { max });
    if (Array.isArray(value.lines)) return coerceText(value.lines, { max });
    if (Array.isArray(value.scenes)) {
      return value.scenes
        .map((scene, index) => {
          const title = coerceText(scene?.title || scene?.name || `场${index + 1}`, { max: 80 });
          const body = coerceText(scene?.body || scene?.text || scene?.content || scene, { max });
          return body ? `${title}\n${body}` : title;
        })
        .filter(Boolean)
        .join("\n\n")
        .slice(0, max);
    }
    // Avoid String(obj) === "[object Object]"
    const parts = Object.values(value)
      .map((item) => coerceText(item, { max }))
      .filter(Boolean);
    if (parts.length) return parts.join("\n").slice(0, max);
    try {
      return JSON.stringify(value).slice(0, max);
    } catch {
      return "";
    }
  }
  return "";
}

export function parseScriptPayload(text) {
  const raw = typeof text === "string" ? text.trim() : coerceText(text);
  if (!raw) return { error: "empty_script", message: "model returned empty script" };

  let parsed = null;
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : raw;
  try {
    parsed = JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        parsed = JSON.parse(candidate.slice(start, end + 1));
      } catch {
        parsed = null;
      }
    }
  }

  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    const title = coerceText(parsed.title, { max: 120 }) || "Untitled";
    const body = coerceText(parsed.script ?? parsed.body ?? parsed.text, { max: 20000 });
    const beats = Array.isArray(parsed.beats)
      ? parsed.beats
          .map((beat, index) => ({
            id: coerceText(beat?.id, { max: 80 }) || `beat-${index + 1}`,
            summary: coerceText(beat?.summary ?? beat?.text, { max: 500 }),
          }))
          .filter((beat) => beat.summary)
      : [];
    if (body || beats.length) {
      return {
        title,
        body: body || beats.map((b) => b.summary).join("\n"),
        beats,
      };
    }
  }

  return {
    title: "Untitled",
    body: raw,
    beats: [{ id: "beat-1", summary: raw.slice(0, 200) }],
  };
}

export function parseCastPayload(text, fallbackNames = []) {
  const raw = String(text || "").trim();
  let parsed = null;
  try {
    const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
    parsed = JSON.parse(fenced ? fenced[1].trim() : raw);
  } catch {
    const start = raw.indexOf("{");
    const end = raw.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        parsed = JSON.parse(raw.slice(start, end + 1));
      } catch {
        parsed = null;
      }
    }
  }
  const list = Array.isArray(parsed?.characters)
    ? parsed.characters
    : Array.isArray(parsed)
      ? parsed
      : null;
  if (list?.length) {
    return list.map((item, index) => ({
      id: String(item?.id || `char-${index + 1}`),
      name: String(item?.name || `角色${index + 1}`).trim().slice(0, 80),
      traits: String(item?.traits || item?.description || "").trim().slice(0, 1000),
      visualPrompt: String(item?.visualPrompt || item?.appearance || "").trim().slice(0, 2000),
      selectedRefIds: Array.isArray(item?.selectedRefIds) ? item.selectedRefIds : [],
    }));
  }
  if (fallbackNames.length) {
    return fallbackNames.map((name, index) => ({
      id: `char-${index + 1}`,
      name,
      traits: "",
      visualPrompt: `Vertical comic portrait of ${name}, consistent character design`,
      selectedRefIds: [],
    }));
  }
  return [
    {
      id: "char-1",
      name: "主角",
      traits: raw.slice(0, 500),
      visualPrompt: "Vertical comic portrait of the main character, consistent design",
      selectedRefIds: [],
    },
  ];
}

export function parseShotsPayload(text, targetSeconds = 30) {
  const raw = String(text || "").trim();
  let parsed = null;
  try {
    const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
    parsed = JSON.parse(fenced ? fenced[1].trim() : raw);
  } catch {
    const start = raw.indexOf("{");
    const end = raw.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        parsed = JSON.parse(raw.slice(start, end + 1));
      } catch {
        parsed = null;
      }
    }
  }
  const list = Array.isArray(parsed?.shots) ? parsed.shots : Array.isArray(parsed) ? parsed : null;
  if (list?.length) {
    return list.map((item, index) => normalizeShot(item, index));
  }
  const approx = Math.max(3, Math.min(12, Math.round(targetSeconds / 5)));
  return Array.from({ length: approx }, (_, index) =>
    normalizeShot(
      {
        narration: raw ? `镜头 ${index + 1}` : "",
        visualPrompt: `Vertical 9:16 comic shot ${index + 1}`,
        durationHint: Math.round(targetSeconds / approx),
      },
      index,
    ),
  );
}

function normalizeShot(item, index) {
  const dialogue = Array.isArray(item?.dialogue)
    ? item.dialogue
        .map((line, lineIndex) => ({
          id: String(line?.id || `dlg-${index + 1}-${lineIndex + 1}`),
          speaker: String(line?.speaker || "").trim().slice(0, 80),
          text: String(line?.text || "").trim().slice(0, 500),
        }))
        .filter((line) => line.text)
    : [];
  return {
    id: String(item?.id || `shot-${index + 1}`),
    order: Number.isFinite(Number(item?.order)) ? Number(item.order) : index + 1,
    beatRef: item?.beatRef ? String(item.beatRef) : null,
    narration: String(item?.narration || "").trim().slice(0, 1000),
    dialogue,
    camera: String(item?.camera || "").trim().slice(0, 200),
    visualPrompt: String(item?.visualPrompt || item?.prompt || "").trim().slice(0, 2000),
    durationHint: Math.max(2, Math.min(15, Number(item?.durationHint) || 5)),
    selectedFrameId: item?.selectedFrameId || null,
    selectedClipId: item?.selectedClipId || null,
    selectedVoiceIds: Array.isArray(item?.selectedVoiceIds) ? item.selectedVoiceIds : [],
  };
}

export function readinessForApprove(stage, ctx) {
  if (stage === "brief") {
    if (!ctx.project?.title) {
      return { ok: false, error: "incomplete", message: "title required", missing: ["title"] };
    }
    return { ok: true };
  }
  if (stage === "script") {
    if (!ctx.script?.currentRevisionId) {
      return { ok: false, error: "incomplete", message: "script revision required", missing: ["script"] };
    }
    return { ok: true };
  }
  if (stage === "cast") {
    const characters = ctx.cast?.characters || [];
    if (!characters.length) {
      return { ok: false, error: "incomplete", message: "at least one character", missing: ["characters"] };
    }
    const missing = characters
      .filter((c) => !(c.selectedRefIds || []).length)
      .map((c) => c.id);
    // Default: every character must have a selected 定妆 ref so later frames stay on-model.
    // Pass requireCastRefs:false only for rare text-only escapes / legacy tests.
    if (ctx.requireCastRefs !== false && missing.length) {
      return {
        ok: false,
        error: "incomplete",
        message: "each character needs a selected 定妆 reference before approve",
        missing,
      };
    }
    return { ok: true };
  }
  if (stage === "shots") {
    if (!(ctx.shots?.shots || []).length) {
      return { ok: false, error: "incomplete", message: "shots required", missing: ["shots"] };
    }
    return { ok: true };
  }
  if (stage === "frames") {
    const missing = (ctx.shots?.shots || [])
      .filter((shot) => !shot.selectedFrameId)
      .map((shot) => shot.id);
    if (missing.length) {
      return {
        ok: false,
        error: "incomplete",
        message: "every shot needs a selected keyframe",
        missing,
      };
    }
    return { ok: true };
  }
  if (stage === "clips") {
    const missing = (ctx.shots?.shots || [])
      .filter((shot) => !shot.selectedClipId)
      .map((shot) => shot.id);
    if (missing.length) {
      return {
        ok: false,
        error: "incomplete",
        message: "every shot needs a selected clip",
        missing,
      };
    }
    return { ok: true };
  }
  if (stage === "voice") {
    const missing = [];
    for (const shot of ctx.shots?.shots || []) {
      const lines = [
        ...(shot.narration ? [{ id: `${shot.id}:narration` }] : []),
        ...((shot.dialogue || []).map((d) => ({ id: d.id })) || []),
      ];
      if (!lines.length) continue;
      if (!(shot.selectedVoiceIds || []).length) missing.push(shot.id);
    }
    if (missing.length) {
      return {
        ok: false,
        error: "incomplete",
        message: "shots with dialogue/narration need selected voice",
        missing,
      };
    }
    return { ok: true };
  }
  if (stage === "edit") {
    if (!(ctx.timeline?.exportAssetIds || []).length && !ctx.hasExport) {
      return { ok: false, error: "incomplete", message: "export required", missing: ["export"] };
    }
    return { ok: true };
  }
  return { ok: false, error: "invalid_stage", message: "unknown stage" };
}
