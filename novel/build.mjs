import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderMarkdown } from "./render.mjs";

const root = dirname(fileURLToPath(import.meta.url));

const sections = [
  {
    id: "chapter",
    label: "开篇正文",
    file: "opening-chapter.md",
  },
  {
    id: "script",
    label: "动漫脚本",
    file: "opening-anime-script.md",
  },
  {
    id: "cards",
    label: "人物卡",
    file: "character-cards.md",
  },
];

function readSection(file) {
  return readFileSync(join(root, file), "utf8");
}

export function buildPageHtml() {
  const nav = sections
    .map(
      (section, index) =>
        `<a class="tab${index === 0 ? " is-active" : ""}" href="#${section.id}" data-tab="${section.id}">${section.label}</a>`,
    )
    .join("");

  const articles = sections
    .map((section, index) => {
      const body = renderMarkdown(readSection(section.file));
      return `<article class="panel${index === 0 ? " is-active" : ""}" id="${section.id}" data-panel="${section.id}">
  <p class="source">源文件：<a href="./${section.file}">${section.file}</a></p>
  <div class="prose">${body}</div>
</article>`;
    })
    .join("\n");

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>钱子轩 · 开篇阅读</title>
  <link rel="icon" href="data:,">
  <style>
    :root {
      --bg: #f6f1e8;
      --paper: #fffdf8;
      --ink: #2b241c;
      --muted: #6d6256;
      --line: #e4d8c8;
      --accent: #8a4b2f;
      --accent-soft: #f0e2d4;
      --code: #f3ebe1;
    }
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; }
    body {
      font-family: "Songti SC", "Noto Serif SC", "Source Han Serif SC", "PingFang SC", "Noto Sans SC", serif;
      background: var(--bg);
      color: var(--ink);
      line-height: 1.85;
    }
    header {
      position: sticky;
      top: 0;
      z-index: 2;
      background: var(--bg);
      border-bottom: 1px solid var(--line);
    }
    .bar {
      max-width: 46rem;
      margin: 0 auto;
      padding: 0.9rem 1rem 0.75rem;
    }
    h1.site {
      margin: 0 0 0.7rem;
      font-size: 1.15rem;
      font-weight: 700;
      letter-spacing: 0.04em;
    }
    .tabs {
      display: flex;
      gap: 0.45rem;
      overflow-x: auto;
      -webkit-overflow-scrolling: touch;
    }
    .tab {
      flex: 0 0 auto;
      text-decoration: none;
      color: var(--muted);
      background: transparent;
      border: 1px solid var(--line);
      border-radius: 999px;
      padding: 0.35rem 0.85rem;
      font-size: 0.95rem;
      font-family: "PingFang SC", "Noto Sans SC", sans-serif;
    }
    .tab.is-active {
      color: var(--accent);
      background: var(--accent-soft);
      border-color: #d7b79f;
    }
    main {
      max-width: 46rem;
      margin: 0 auto;
      padding: 1rem 1rem 3rem;
    }
    .panel {
      display: none;
      background: var(--paper);
      border: 1px solid var(--line);
      border-radius: 16px;
      padding: 1.15rem 1.1rem 1.6rem;
      box-shadow: 0 8px 24px rgba(70, 48, 28, 0.05);
    }
    .panel.is-active { display: block; }
    .source {
      margin: 0 0 1rem;
      color: var(--muted);
      font-size: 0.85rem;
      font-family: "PingFang SC", "Noto Sans SC", sans-serif;
    }
    .source a { color: var(--accent); }
    .prose h1 { font-size: 1.55rem; line-height: 1.4; margin: 0 0 1rem; }
    .prose h2 { font-size: 1.22rem; margin: 1.6rem 0 0.7rem; }
    .prose h3 { font-size: 1.05rem; margin: 1.2rem 0 0.5rem; }
    .prose p { margin: 0 0 0.95rem; }
    .prose ul, .prose ol { margin: 0 0 1rem; padding-left: 1.3rem; }
    .prose li { margin: 0.25rem 0; }
    .prose hr { border: 0; border-top: 1px solid var(--line); margin: 1.4rem 0; }
    .prose blockquote {
      margin: 0 0 1rem;
      padding: 0.2rem 0 0.2rem 0.9rem;
      border-left: 3px solid #d7b79f;
      color: var(--muted);
    }
    .prose code {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 0.88em;
      background: var(--code);
      padding: 0.08em 0.35em;
      border-radius: 4px;
    }
    .prose strong { font-weight: 700; }
    @media (max-width: 640px) {
      .bar { padding: 0.75rem 0.8rem 0.65rem; }
      main { padding: 0.75rem 0.7rem 2.4rem; }
      .panel { padding: 1rem 0.9rem 1.3rem; border-radius: 12px; }
      .prose h1 { font-size: 1.35rem; }
      body { line-height: 1.8; }
    }
  </style>
</head>
<body>
  <header>
    <div class="bar">
      <h1 class="site">钱子轩 · 开篇阅读</h1>
      <nav class="tabs" aria-label="文稿切换">${nav}</nav>
    </div>
  </header>
  <main>
    ${articles}
  </main>
  <script>
    const tabs = Array.from(document.querySelectorAll("[data-tab]"));
    const panels = Array.from(document.querySelectorAll("[data-panel]"));

    function show(id) {
      const known = panels.some((panel) => panel.dataset.panel === id);
      const next = known ? id : "chapter";
      tabs.forEach((tab) => tab.classList.toggle("is-active", tab.dataset.tab === next));
      panels.forEach((panel) => panel.classList.toggle("is-active", panel.dataset.panel === next));
    }

    function fromHash() {
      show((location.hash || "#chapter").slice(1));
    }

    tabs.forEach((tab) => {
      tab.addEventListener("click", (event) => {
        event.preventDefault();
        const id = tab.dataset.tab;
        history.replaceState(null, "", "#" + id);
        show(id);
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    });

    window.addEventListener("hashchange", fromHash);
    fromHash();
  </script>
</body>
</html>
`;
}

export function writePage(outFile = join(root, "index.html")) {
  writeFileSync(outFile, buildPageHtml());
  return outFile;
}

const isDirectRun = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isDirectRun) {
  const out = writePage();
  console.log(`wrote ${out}`);
}
