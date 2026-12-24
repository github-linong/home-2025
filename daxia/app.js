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

  fillFields(store.load(seed));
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
