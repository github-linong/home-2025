# Cast sheets photoreal regen

## Goal

Regenerate C01–C08 turnaround sheets as **live-action photoreal** (match earlier `chen-ye-bust.png`), not comic/line-art.

## Scope

- Rewrite prompts: drop `线稿与上色` / illustration cues; add explicit anti-comic + photoreal photography language.
- Keep layout: left face close-up + right three-view, 1920×832, `wan2.7-image-pro`.
- Archive comic sheets under `assets/cast/archive/sheets-comic-v1/`.
- C01 optionally reference `chen-ye-bust.png` for face lock.

## Non-goals

- No video regen until user approves new sheets.
- No face bone edits beyond style fix.

## Steps

1. Archive current comic sheets.
2. Build photoreal prompts + API requests.
3. Sequential generate C01–C08 via `/api/ai/media/generate`.
4. Rename outputs, update `cast-index.json` + canvas nodes.
5. User review.

## Risks / open questions

- Model may still drift toward “character sheet = illustration”; strong negative prompts help but not guaranteed.
- i2v identity lock still depends on sheet quality after approval.

## Acceptance

- Sheets look like real photographed people (skin pores/fabric), not manga line art.
- All eight files on canvas; comic versions archived.

## Done (2026-11-03)

- Root cause: user prompt suffix `高精细写实线稿与上色` pushed wan2.7-image-pro into comic/line-art.
- Round 2 (Chinese “写实+禁漫画”) was still not enough / canvas kept old same-path previews.
- Round 3: **rewrote prompts in English** as “photographic reference board / Canon R5 / skin pores”, removed 设定图/三视图/线稿; new files `*-photo-v3.png`; canvas URLs retargeted.
- Browser screenshot confirms C01–C08 now match live-action style of G frames.
