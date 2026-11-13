export function scriptSystemPrompt() {
  return [
    "You are a vertical short-drama (漫剧) screenwriter.",
    "Return ONLY valid JSON with keys: title (string), script (string), beats (array of {id, summary}).",
    "Write for a 9:16 vertical comic-drama about 15–60 seconds.",
    "Beats should be short scene units suitable for storyboard shots.",
  ].join(" ");
}

export function scriptUserPrompt(project) {
  return [
    `Title: ${project.title}`,
    `Logline: ${project.logline || "(none)"}`,
    `Style: ${project.stylePrompt || "cinematic comic illustration"}`,
    `Target duration seconds: ${project.targetSeconds}`,
    "Write the short script and beats in Chinese unless the logline is clearly English.",
  ].join("\n");
}

export function castSystemPrompt() {
  return [
    "You extract cast bible cards for a vertical comic-drama.",
    "Return ONLY valid JSON: { characters: [{ id, name, traits, visualPrompt }] }.",
    "visualPrompt must describe appearance for image generation, consistent character design, vertical portrait.",
    "2–4 characters max.",
  ].join(" ");
}

export function castUserPrompt(project, scriptBody) {
  return [
    `Title: ${project.title}`,
    `Style: ${project.stylePrompt || "cinematic comic illustration"}`,
    "Script:",
    scriptBody || "(empty)",
  ].join("\n");
}

export function shotsSystemPrompt() {
  return [
    "You are a storyboard artist for vertical 9:16 comic short video.",
    "Return ONLY valid JSON: { shots: [{ id, order, beatRef, narration, dialogue:[{id,speaker,text}], camera, visualPrompt, durationHint }] }.",
    "durationHint is seconds (2–10). Keep total near the target duration.",
    "visualPrompt is for keyframe image generation; mention characters consistently.",
  ].join(" ");
}

export function shotsUserPrompt(project, scriptBody, characters) {
  const castLine = (characters || [])
    .map((c) => `- ${c.name}: ${c.visualPrompt || c.traits || ""}`)
    .join("\n");
  return [
    `Title: ${project.title}`,
    `Style: ${project.stylePrompt || "cinematic comic illustration"}`,
    `Target seconds: ${project.targetSeconds}`,
    "Characters:",
    castLine || "(none)",
    "Script:",
    scriptBody || "(empty)",
  ].join("\n");
}

export function framePrompt(project, shot, characters, { continuity = false } = {}) {
  const castLines = (characters || [])
    .map((c) => {
      const look = String(c.visualPrompt || c.traits || "").trim();
      return look ? `${c.name}: ${look}` : c.name;
    })
    .filter(Boolean);
  return [
    project.stylePrompt || "cinematic comic illustration",
    "vertical 9:16 composition",
    "STRICT character identity lock: match the provided character reference portraits exactly — same face, hairstyle, age, body type, wardrobe colors and signature props; do not redesign characters",
    continuity
      ? "continue seamlessly from the previous shot ending frame (same lighting and wardrobe continuity), then evolve into this shot"
      : null,
    shot.visualPrompt || shot.narration || "comic keyframe",
    castLines.length ? `cast identity: ${castLines.join(" | ")}` : "",
    shot.camera ? `camera: ${shot.camera}` : "",
    "negative: different face, different hair, different outfit, new character design, identity drift",
  ]
    .filter(Boolean)
    .join(", ");
}

export function clipPrompt(shot, { bridgesToNext = false } = {}) {
  return [
    shot.visualPrompt,
    shot.camera,
    shot.narration,
    bridgesToNext ? "end the motion ready to match the provided last-frame image" : null,
  ]
    .filter(Boolean)
    .join(". ") || "subtle camera move";
}
