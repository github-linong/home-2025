import { CHARACTER_GRAPH, STORY_GRAPH, TIMELINE, VISUALS } from "./atlas.js";
import { renderGraph } from "./graph.js";
import { PAGE_INTRO, PAGE_TITLE, SECTIONS, seedFields } from "./seed.js";
import { createNotesStore } from "./store.js";

const store = createNotesStore(window.localStorage);
const seed = seedFields();

const titleEl = document.getElementById("page-title");
const introEl = document.getElementById("page-intro");
const navEl = document.getElementById("section-nav");
const mainEl = document.getElementById("notes");
const statusEl = document.getElementById("save-status");
const saveBtn = document.getElementById("save-btn");
const resetBtn = document.getElementById("reset-btn");

function setStatus(text) {
  if (statusEl) statusEl.textContent = text;
}

function syncToolbarSpace() {
  const toolbar = document.querySelector(".toolbar");
  if (!toolbar) return;
  const space = Math.ceil(toolbar.getBoundingClientRect().height + 28);
  document.documentElement.style.setProperty("--toolbar-space", `${space}px`);
}

function collectFields() {
  /** @type {Record<string, string>} */
  const fields = {};
  for (const area of mainEl.querySelectorAll("textarea[data-field]")) {
    fields[area.getAttribute("data-field")] = area.value;
  }
  return fields;
}

function fitTextarea(area) {
  area.style.height = "auto";
  area.style.height = `${area.scrollHeight}px`;
}

function fillFields(fields) {
  for (const area of mainEl.querySelectorAll("textarea[data-field]")) {
    const id = area.getAttribute("data-field");
    area.value = fields[id] ?? seed[id] ?? "";
    fitTextarea(area);
  }
}

function render() {
  titleEl.textContent = PAGE_TITLE;
  introEl.textContent = PAGE_INTRO;
  document.title = PAGE_TITLE;

  navEl.replaceChildren();
  mainEl.replaceChildren();

  for (const section of SECTIONS) {
    const link = document.createElement("a");
    link.href = `#${section.id}`;
    link.textContent = section.title;
    navEl.append(link);

    const block = document.createElement("section");
    block.id = section.id;
    block.className = "note-section";
    if (section.id === "undecided") block.dataset.tone = "open";

    const kicker = document.createElement("p");
    kicker.className = "section-kicker";
    kicker.textContent = section.id === "undecided" ? "尚待落笔" : "资料分卷";

    const heading = document.createElement("h2");
    heading.textContent = section.title;
    block.append(kicker, heading);

    for (const item of section.items) {
      const card = document.createElement("article");
      card.className = "note-card";

      const label = document.createElement("label");
      label.htmlFor = `field-${item.id}`;
      label.textContent = item.title;

      const area = document.createElement("textarea");
      area.id = `field-${item.id}`;
      area.dataset.field = item.id;
      area.rows = 6;
      area.spellcheck = false;
      area.addEventListener("input", () => fitTextarea(area));

      card.append(label, area);
      block.append(card);
    }

    mainEl.append(block);
  }

  renderAtlas();
  fillFields(store.load(seed));
}

function addNav(id, title) {
  const link = document.createElement("a");
  link.href = `#${id}`;
  link.textContent = title;
  navEl.append(link);
}

function makeSection(id, title, kicker) {
  addNav(id, title);
  const block = document.createElement("section");
  block.id = id;
  block.className = "note-section";
  const label = document.createElement("p");
  label.className = "section-kicker";
  label.textContent = kicker;
  const heading = document.createElement("h2");
  heading.textContent = title;
  block.append(label, heading);
  mainEl.append(block);
  return block;
}

function addNote(block, id, title) {
  const card = document.createElement("article");
  card.className = "note-card";
  const label = document.createElement("label");
  label.htmlFor = `field-${id}`;
  label.textContent = title;
  const area = document.createElement("textarea");
  area.id = `field-${id}`;
  area.dataset.field = id;
  area.rows = 4;
  area.spellcheck = false;
  area.addEventListener("input", () => fitTextarea(area));
  card.append(label, area);
  block.append(card);
}

function renderAtlas() {
  const relations = makeSection("relations", "人物关系", "关系图");
  relations.append(renderGraph(CHARACTER_GRAPH));
  addNote(relations, "relations-note", "关系说明");

  const story = makeSection("story-graph", "故事关系", "全篇关系");
  story.append(renderGraph(STORY_GRAPH));
  addNote(story, "story-graph-note", "关系说明");

  const timeline = makeSection("timeline", "时间线", "先后");
  const list = document.createElement("ol");
  list.className = "timeline";
  for (const item of TIMELINE) {
    const row = document.createElement("li");
    const when = document.createElement("strong");
    when.textContent = item.when;
    const state = document.createElement("span");
    state.className = "timeline-state";
    state.textContent = item.state;
    const what = document.createElement("p");
    what.textContent = item.what;
    row.append(when, state, what);
    list.append(row);
  }
  timeline.append(list);

  const synopsis = makeSection("synopsis", "梗概", "全篇");
  addNote(synopsis, "synopsis", "剧情梗概");

  const visual = makeSection("visuals", "形象参考", "草图");
  addNote(visual, "visual-note", "使用说明");
  const gallery = document.createElement("div");
  gallery.className = "visual-grid";
  for (const item of VISUALS) {
    const figure = document.createElement("figure");
    const image = document.createElement("img");
    image.src = item.src;
    image.alt = item.title;
    image.loading = "lazy";
    const caption = document.createElement("figcaption");
    caption.textContent = `${item.title}。${item.note}`;
    figure.append(image, caption);
    gallery.append(figure);
  }
  visual.append(gallery);
}

saveBtn.addEventListener("click", () => {
  store.save(collectFields());
  setStatus("已保存。刷新后仍会读出这次的文字。");
});

resetBtn.addEventListener("click", () => {
  const ok = window.confirm("恢复为页面初始资料？已保存的修改会清掉。");
  if (!ok) return;
  store.clear();
  fillFields(seed);
  setStatus("已恢复初始资料。");
});

render();
setStatus("尚未改动，或已载入上次保存的文字。");
syncToolbarSpace();
window.addEventListener("resize", syncToolbarSpace);
