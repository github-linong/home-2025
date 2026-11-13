/**
 * Stage refine: presets, proposal JSON parsing, and safe patch merge.
 */
import {
  coerceText,
  parseCastPayload,
  parseScriptPayload,
  parseShotsPayload,
} from "./schema.js";

export const REFINE_STAGES = ["brief", "script", "cast", "shots"];

export const STAGE_META = {
  brief: {
    label: "立项",
    mission: "定下竖屏短片的标题、一句话梗概、画风与目标时长，作为后续所有阶段的总纲。",
  },
  script: {
    label: "剧本",
    mission: "写出可拆镜的短剧本文与节拍，服务约数十秒的 9:16 漫剧，不是长剧剧本。",
  },
  cast: {
    label: "角色",
    mission: "整理角色卡与外形提示，保证后续出图/出镜人物可辨识、可复用。",
  },
  shots: {
    label: "分镜",
    mission: "把剧本拆成有序镜头：旁白/对白、景别、画面提示与时长，供关键帧与镜头视频使用。",
  },
};

export const REFINE_PRESETS = {
  tighter: {
    label: "更紧凑",
    message: "压缩冗余，节奏更紧，总信息量不增加。适合竖屏短片。",
  },
  conflict: {
    label: "加强冲突",
    message: "加强人物对立或外部压力，开场更快进入冲突，保持时长约束。",
  },
  vertical: {
    label: "更适合竖屏",
    message: "镜头与文案更适合 9:16：少广景叙事、多特写/反应、对白更短。",
  },
  shorten: {
    label: "缩短约 20%",
    message: "整体缩短约 20% 篇幅或镜头时长，删弱节拍，保留高潮。",
  },
  motives: {
    label: "补全动机",
    message: "补全角色动机与关系，让对白和行为更有因果，不要无故加人。",
  },
};

export function emptyThread(stage) {
  return { stage, messages: [], proposals: [] };
}

export function canRefineStage(stages, stage) {
  if (!REFINE_STAGES.includes(stage)) {
    return { ok: false, error: "invalid_stage", message: "refine not supported for this stage" };
  }
  const current = stages?.[stage];
  if (!current) return { ok: false, error: "invalid_stage", message: "unknown stage" };
  if (current.status === "locked") {
    return { ok: false, error: "stage_locked", message: `${stage} is locked` };
  }
  if (current.status === "approved") {
    return {
      ok: false,
      error: "stage_approved",
      message: `${stage} is approved; reject first to refine`,
    };
  }
  if (current.status === "running") {
    return { ok: false, error: "stage_running", message: `${stage} is generating` };
  }
  return { ok: true };
}

export function refineSystemPrompt(stage) {
  const meta = STAGE_META[stage] || { label: stage, mission: "" };
  const schemas = {
    brief:
      '{ "summary": string, "patch": { "title": string, "logline": string, "stylePrompt": string, "targetSeconds": number } }',
    script:
      '{ "summary": string, "patch": { "title": string, "body": string, "beats": [{ "id": string, "summary": string }] } }',
    cast:
      '{ "summary": string, "patch": { "characters": [{ "id": string, "name": string, "traits": string, "visualPrompt": string }] } }',
    shots:
      '{ "summary": string, "patch": { "shots": [{ "id": string, "order": number, "narration": string, "dialogue": [{ "id": string, "speaker": string, "text": string }], "camera": string, "visualPrompt": string, "durationHint": number }] } }',
  };
  return [
    "你是「AI 竖屏漫剧工作台」里的阶段优化助手。",
    "产品：用户在做 9:16 竖屏短视频漫剧（约 15–60 秒），流程半自动，每阶段人工确认后才进入下一阶段。",
    `当前阶段：${meta.label}（${stage}）。阶段目标：${meta.mission}`,
    "你只优化本阶段文档，不要声称已应用到下游阶段，不要解锁或跳过门禁。",
    "回复给机器解析：只输出一个 JSON 对象，不要 Markdown 解释。schema：",
    schemas[stage],
    "summary 用中文写给人看的改动说明（一两句）。叙事字段默认中文（除非原文是英文）。",
    "尽量保留已有 id；不要清空选片指针；不要无故增删角色/镜头数量，除非用户明确要求。",
  ].join("\n");
}

export function buildProjectContext(bundle) {
  const p = bundle?.project || {};
  const stages = p.stages || {};
  const approved = Object.entries(stages)
    .filter(([, s]) => s?.status === "approved")
    .map(([id]) => STAGE_META[id]?.label || id);
  const scriptRev = (bundle?.script?.revisions || []).find(
    (r) => r.id === bundle?.script?.currentRevisionId,
  );
  const castNames = (bundle?.cast?.characters || []).map((c) => c.name).filter(Boolean);
  const shotCount = (bundle?.shots?.shots || []).length;
  return [
    "【项目上下文】",
    `标题：${p.title || "（未命名）"}`,
    `梗概：${p.logline || "（空）"}`,
    `画风：${p.stylePrompt || "（空）"}`,
    `画幅：${p.aspectRatio || "9:16"}；目标时长：${p.targetSeconds ?? "?"} 秒`,
    approved.length ? `已确认阶段：${approved.join("、")}` : "已确认阶段：无",
    scriptRev?.body ? `当前剧本草稿（节选）：${String(scriptRev.body).slice(0, 800)}` : null,
    castNames.length ? `角色：${castNames.join("、")}` : null,
    shotCount ? `分镜数：${shotCount}` : null,
  ]
    .filter(Boolean)
    .join("\n");
}

export function formatCanonicalReadable(stage, canonical) {
  if (stage === "brief") {
    return [
      `标题：${canonical.title || ""}`,
      `梗概：${canonical.logline || ""}`,
      `画风：${canonical.stylePrompt || ""}`,
      `目标时长：${canonical.targetSeconds ?? ""} 秒`,
    ].join("\n");
  }
  if (stage === "script") {
    const beats = (canonical.beats || [])
      .map((b, i) => `${i + 1}. ${coerceText(b.summary)}`)
      .filter((line) => line.length > 3)
      .join("\n");
    return [
      `标题：${coerceText(canonical.title)}`,
      "正文：",
      coerceText(canonical.body),
      beats ? `节拍：\n${beats}` : "",
    ]
      .filter(Boolean)
      .join("\n");
  }
  if (stage === "cast") {
    return (canonical.characters || [])
      .map(
        (c, i) =>
          `${i + 1}. ${c.name}\n   特质：${c.traits || "（无）"}\n   外形：${c.visualPrompt || "（无）"}`,
      )
      .join("\n\n") || "（尚无角色）";
  }
  if (stage === "shots") {
    return (canonical.shots || [])
      .map((s) => {
        const dlg = (s.dialogue || []).map((d) => `    ${d.speaker || "?"}：${d.text}`).join("\n");
        return [
          `镜头 ${s.order ?? ""}（${s.durationHint ?? "?"}s）`,
          s.camera ? `  景别：${s.camera}` : null,
          s.narration ? `  旁白：${s.narration}` : null,
          dlg ? `  对白：\n${dlg}` : null,
          s.visualPrompt ? `  画面：${s.visualPrompt}` : null,
        ]
          .filter(Boolean)
          .join("\n");
      })
      .join("\n\n") || "（尚无分镜）";
  }
  return JSON.stringify(canonical);
}

/** Human-readable preview for UI (not raw JSON). */
export function formatPatchPreview(stage, patch) {
  if (!patch || typeof patch !== "object") return "";
  if (stage === "brief") {
    return [
      patch.title ? `标题：${patch.title}` : null,
      patch.logline ? `梗概：${patch.logline}` : null,
      patch.stylePrompt ? `画风：${patch.stylePrompt}` : null,
      patch.targetSeconds != null ? `时长：${patch.targetSeconds} 秒` : null,
    ]
      .filter(Boolean)
      .join("\n");
  }
  if (stage === "script") {
    const beats = (patch.beats || [])
      .map((b, i) => `· ${coerceText(b.summary || b.id || i + 1)}`)
      .filter((line) => line.length > 2)
      .join("\n");
    const body = coerceText(patch.body, { max: 1200 });
    const title = coerceText(patch.title, { max: 120 });
    return [
      title ? `标题：${title}` : null,
      body ? `正文：\n${body}` : null,
      beats ? `节拍：\n${beats}` : null,
    ]
      .filter(Boolean)
      .join("\n\n");
  }
  if (stage === "cast") {
    return (patch.characters || [])
      .map((c) => `· ${c.name}：${c.traits || c.visualPrompt || ""}`)
      .join("\n");
  }
  if (stage === "shots") {
    return (patch.shots || [])
      .map((s) => {
        const line = s.narration || (s.dialogue || []).map((d) => d.text).join(" / ") || s.visualPrompt;
        return `· 镜${s.order ?? ""}（${s.durationHint ?? "?"}s） ${line || ""}`;
      })
      .join("\n");
  }
  return "";
}

export function buildRefineUserPrompt({ stage, bundle, canonical, message, recentMessages }) {
  const meta = STAGE_META[stage] || { label: stage, mission: "" };
  const history = (recentMessages || [])
    .slice(-8)
    .map((m) => `${m.role === "user" ? "用户" : "助手"}：${m.content}`)
    .join("\n");
  return [
    buildProjectContext(bundle),
    "",
    `【当前任务】优化「${meta.label}」阶段。`,
    `阶段目标：${meta.mission}`,
    "",
    "【本阶段当前内容】",
    formatCanonicalReadable(stage, canonical),
    "",
    "【机器可读副本（改 patch 时对齐字段）】",
    JSON.stringify(canonical),
    history ? `\n【最近对话】\n${history}` : "",
    "",
    `【用户本轮要求】\n${message}`,
    "",
    "请输出 JSON：summary（中文改动说明）+ patch（完整更新后的本阶段内容）。",
  ]
    .filter((line) => line !== null && line !== undefined)
    .join("\n");
}

export function parseRefineProposal(text) {
  const raw = String(text || "").trim();
  if (!raw) return { error: "empty_refine", message: "empty model reply" };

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

  if (!parsed || typeof parsed !== "object") {
    return { error: "invalid_refine_json", message: "model did not return JSON", raw };
  }

  const summary = String(parsed.summary || parsed.message || "优化提案").trim().slice(0, 500);
  const patch = parsed.patch && typeof parsed.patch === "object" ? parsed.patch : parsed;
  return { summary, patch, raw };
}

export function canonicalForStage(stage, bundle) {
  if (stage === "brief") {
    const rev = currentBrief(bundle.brief, bundle.project);
    return {
      title: rev.title,
      logline: rev.logline,
      stylePrompt: rev.stylePrompt,
      targetSeconds: rev.targetSeconds,
      aspectRatio: bundle.project.aspectRatio,
    };
  }
  if (stage === "script") {
    const rev = (bundle.script.revisions || []).find((r) => r.id === bundle.script.currentRevisionId);
    return rev
      ? { title: rev.title, body: rev.body, beats: rev.beats || [] }
      : { title: bundle.project.title, body: "", beats: [] };
  }
  if (stage === "cast") {
    return { characters: bundle.cast.characters || [] };
  }
  if (stage === "shots") {
    return { shots: bundle.shots.shots || [] };
  }
  return {};
}

export function currentBrief(brief, project) {
  const rev = (brief?.revisions || []).find((r) => r.id === brief?.currentRevisionId);
  if (rev) {
    return {
      title: rev.title,
      logline: rev.logline,
      stylePrompt: rev.stylePrompt,
      targetSeconds: rev.targetSeconds,
    };
  }
  return {
    title: project.title,
    logline: project.logline || "",
    stylePrompt: project.stylePrompt || "",
    targetSeconds: project.targetSeconds,
  };
}

/** Merge AI patch onto current document without dropping selection pointers. */
export function mergePatch(stage, canonical, patch) {
  if (stage === "brief") {
    const next = { ...canonical };
    if (typeof patch.title === "string" && patch.title.trim()) next.title = patch.title.trim().slice(0, 120);
    if (typeof patch.logline === "string") next.logline = patch.logline.trim().slice(0, 2000);
    if (typeof patch.stylePrompt === "string") next.stylePrompt = patch.stylePrompt.trim().slice(0, 2000);
    const seconds = Number(patch.targetSeconds);
    if (Number.isFinite(seconds) && seconds >= 5 && seconds <= 180) {
      next.targetSeconds = Math.round(seconds);
    }
    return next;
  }

  if (stage === "script") {
    // Normalize nested body objects before parse — String(obj) would become "[object Object]".
    const normalized = {
      title: coerceText(patch.title ?? canonical.title, { max: 120 }),
      script: coerceText(patch.body ?? patch.script ?? canonical.body, { max: 20000 }),
      beats: Array.isArray(patch.beats)
        ? patch.beats.map((beat, index) => ({
            id: coerceText(beat?.id, { max: 80 }) || `beat-${index + 1}`,
            summary: coerceText(beat?.summary ?? beat?.text, { max: 500 }),
          }))
        : canonical.beats,
    };
    const parsed = parseScriptPayload(JSON.stringify(normalized));
    return {
      title: parsed.title,
      body: parsed.body,
      beats: parsed.beats,
    };
  }

  if (stage === "cast") {
    const list = Array.isArray(patch.characters)
      ? patch.characters
      : parseCastPayload(JSON.stringify(patch));
    const byId = new Map((canonical.characters || []).map((c) => [c.id, c]));
    return {
      characters: list.map((item, index) => {
        const id = String(item.id || `char-${index + 1}`);
        const prev = byId.get(id);
        return {
          id,
          name: String(item.name || prev?.name || `角色${index + 1}`).trim().slice(0, 80),
          traits: String(item.traits || prev?.traits || "").trim().slice(0, 1000),
          visualPrompt: String(item.visualPrompt || prev?.visualPrompt || "").trim().slice(0, 2000),
          selectedRefIds: prev?.selectedRefIds || [],
        };
      }),
    };
  }

  if (stage === "shots") {
    const list = Array.isArray(patch.shots) ? patch.shots : parseShotsPayload(JSON.stringify(patch));
    const byId = new Map((canonical.shots || []).map((s) => [s.id, s]));
    return {
      shots: list.map((item, index) => {
        const id = String(item.id || `shot-${index + 1}`);
        const prev = byId.get(id);
        const dialogue = Array.isArray(item.dialogue)
          ? item.dialogue
              .map((line, lineIndex) => ({
                id: String(line?.id || prev?.dialogue?.[lineIndex]?.id || `dlg-${index + 1}-${lineIndex + 1}`),
                speaker: String(line?.speaker || "").trim().slice(0, 80),
                text: String(line?.text || "").trim().slice(0, 500),
              }))
              .filter((line) => line.text)
          : prev?.dialogue || [];
        return {
          id,
          order: Number.isFinite(Number(item.order)) ? Number(item.order) : prev?.order || index + 1,
          beatRef: item.beatRef ?? prev?.beatRef ?? null,
          narration: String(item.narration ?? prev?.narration ?? "").trim().slice(0, 1000),
          dialogue,
          camera: String(item.camera ?? prev?.camera ?? "").trim().slice(0, 200),
          visualPrompt: String(item.visualPrompt ?? prev?.visualPrompt ?? "").trim().slice(0, 2000),
          durationHint: Math.max(
            2,
            Math.min(15, Number(item.durationHint) || prev?.durationHint || 5),
          ),
          selectedFrameId: prev?.selectedFrameId || null,
          selectedClipId: prev?.selectedClipId || null,
          selectedVoiceIds: prev?.selectedVoiceIds || [],
        };
      }),
    };
  }

  return canonical;
}

export function resolveRefineMessage({ message, preset }) {
  const text = typeof message === "string" ? message.trim() : "";
  if (preset && REFINE_PRESETS[preset]) {
    const presetText = REFINE_PRESETS[preset].message;
    return text ? `${presetText}\n\n补充：${text}` : presetText;
  }
  if (!text) return { error: "empty_message", message: "message or preset required" };
  return text;
}
