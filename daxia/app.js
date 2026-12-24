import { CHARACTER_GRAPH, STORY_GRAPH, TIMELINE, VISUALS } from "./atlas.js";
import { renderGraph } from "./graph.js";
import { PAGE_INTRO, PAGE_TITLE, SECTIONS, seedFields } from "./seed.js";

const seed = seedFields();

const titleEl = document.getElementById("page-title");
const introEl = document.getElementById("page-intro");
const navEl = document.getElementById("section-nav");
const mainEl = document.getElementById("notes");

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
      block.append(makeNote(item.id, item.title, item.body));
    }

    mainEl.append(block);
  }

  renderAtlas();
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

function makeNote(id, title, body) {
  const card = document.createElement("article");
  card.className = "note-card";
  const label = document.createElement("h3");
  label.id = `field-${id}`;
  label.textContent = title;
  const text = document.createElement("p");
  text.className = "note-text";
  text.dataset.field = id;
  text.textContent = body ?? seed[id] ?? "";
  card.append(label, text);
  return card;
}

function renderAtlas() {
  const relations = makeSection("relations", "人物关系", "关系图");
  relations.append(renderGraph(CHARACTER_GRAPH));
  relations.append(makeNote("relations-note", "关系说明", seed["relations-note"]));

  const story = makeSection("story-graph", "故事关系", "全篇关系");
  story.append(renderGraph(STORY_GRAPH));
  story.append(makeNote("story-graph-note", "关系说明", seed["story-graph-note"]));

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
  synopsis.append(makeNote("synopsis", "剧情梗概", seed.synopsis));

  const visual = makeSection("visuals", "形象参考", "草图");
  visual.append(makeNote("visual-note", "使用说明", seed["visual-note"]));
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

render();
