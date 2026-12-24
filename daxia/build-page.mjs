/**
 * Write the read-only notes page as static HTML.
 * The published page must show its text even when JavaScript does not run.
 *
 * Usage: node daxia/build-page.mjs
 */

import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { CHARACTER_GRAPH, STORY_GRAPH, TIMELINE, VISUALS } from "./atlas.js";
import { PAGE_INTRO, PAGE_TITLE, SECTIONS, seedFields } from "./seed.js";

const root = dirname(fileURLToPath(import.meta.url));
const seed = seedFields();

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function note(id, title, body) {
  return `        <article class="note-card">
          <h3 id="field-${escapeHtml(id)}">${escapeHtml(title)}</h3>
          <p class="note-text" data-field="${escapeHtml(id)}">${escapeHtml(body)}</p>
        </article>`;
}

function section(id, title, kicker, inner, tone) {
  const toneAttr = tone ? ` data-tone="${escapeHtml(tone)}"` : "";
  return `      <section id="${escapeHtml(id)}" class="note-section"${toneAttr}>
        <p class="section-kicker">${escapeHtml(kicker)}</p>
        <h2>${escapeHtml(title)}</h2>
${inner}
      </section>`;
}

function graphSvg(graph) {
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const edges = [];
  for (const edge of graph.edges) {
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);
    if (!from || !to) continue;
    const edgeClass = edge.undecided ? "edge undecided" : "edge";
    const labelClass = edge.undecided ? "edge-label undecided" : "edge-label";
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const length = Math.hypot(dx, dy) || 1;
    const x = (from.x + to.x) / 2 - (dy / length) * 12;
    const y = (from.y + to.y) / 2 + (dx / length) * 12;
    edges.push(
      `          <line x1="${from.x}" y1="${from.y}" x2="${to.x}" y2="${to.y}" class="${edgeClass}"></line>`,
      `          <text x="${x}" y="${y}" class="${labelClass}">${escapeHtml(edge.label)}</text>`,
    );
  }
  const nodes = graph.nodes.flatMap((node) => {
    const nodeClass = node.undecided ? "node undecided" : "node";
    return [
      `          <circle cx="${node.x}" cy="${node.y}" r="28" class="${nodeClass}"></circle>`,
      `          <text x="${node.x}" y="${node.y + 46}" class="node-label">${escapeHtml(node.label)}</text>`,
    ];
  });
  return `        <svg class="knowledge-graph" viewBox="0 0 ${graph.width} ${graph.height}" role="img">
${edges.join("\n")}
${nodes.join("\n")}
        </svg>`;
}

const nav = [
  ...SECTIONS.map((item) => `        <a href="#${escapeHtml(item.id)}">${escapeHtml(item.title)}</a>`),
  `        <a href="#relations">人物关系</a>`,
  `        <a href="#story-graph">故事关系</a>`,
  `        <a href="#timeline">时间线</a>`,
  `        <a href="#synopsis">梗概</a>`,
  `        <a href="#visuals">形象参考</a>`,
].join("\n");

const noteSections = SECTIONS.map((item) => {
  const cards = item.items.map((entry) => note(entry.id, entry.title, entry.body)).join("\n");
  const kicker = item.id === "undecided" ? "尚待落笔" : "资料分卷";
  const tone = item.id === "undecided" ? "open" : "";
  return section(item.id, item.title, kicker, cards, tone);
}).join("\n");

const timelineItems = TIMELINE.map(
  (item) => `          <li>
            <strong>${escapeHtml(item.when)}</strong>
            <span class="timeline-state">${escapeHtml(item.state)}</span>
            <p>${escapeHtml(item.what)}</p>
          </li>`,
).join("\n");

const figures = VISUALS.map(
  (item) => `          <figure>
            <img src="${escapeHtml(item.src)}" alt="${escapeHtml(item.title)}" />
            <figcaption>${escapeHtml(`${item.title}。${item.note}`)}</figcaption>
          </figure>`,
).join("\n");

const html = `<!DOCTYPE html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${escapeHtml(PAGE_TITLE)}</title>
    <link rel="icon" href="data:," />
    <link rel="stylesheet" href="./styles.css" />
  </head>
  <body>
    <div class="page">
      <header class="masthead">
        <p class="eyebrow">江湖手记</p>
        <div class="title-row">
          <span class="seal" aria-hidden="true">侠</span>
          <h1 id="page-title">${escapeHtml(PAGE_TITLE)}</h1>
        </div>
        <p class="intro" id="page-intro">${escapeHtml(PAGE_INTRO)}</p>
        <p class="hint">本页只供阅读。内容以源文件为准。</p>
      </header>

      <nav id="section-nav" aria-label="资料分区">
${nav}
      </nav>

      <main id="notes">
${noteSections}
${section(
  "relations",
  "人物关系",
  "关系图",
  `${graphSvg(CHARACTER_GRAPH)}\n${note("relations-note", "关系说明", seed["relations-note"])}`,
)}
${section(
  "story-graph",
  "故事关系",
  "全篇关系",
  `${graphSvg(STORY_GRAPH)}\n${note("story-graph-note", "关系说明", seed["story-graph-note"])}`,
)}
${section("timeline", "时间线", "先后", `        <ol class="timeline">
${timelineItems}
        </ol>`)}
${section("synopsis", "梗概", "全篇", note("synopsis", "剧情梗概", seed.synopsis))}
${section(
  "visuals",
  "形象参考",
  "草图",
  `${note("visual-note", "使用说明", seed["visual-note"])}
        <div class="visual-grid">
${figures}
        </div>`,
)}
      </main>
    </div>
  </body>
</html>
`;

writeFileSync(join(root, "index.html"), html);
console.log("wrote daxia/index.html");
