import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderInline, renderMarkdown } from "./render.mjs";
import { buildPageHtml } from "./build.mjs";

const root = dirname(fileURLToPath(import.meta.url));

assert.equal(renderInline("剑**攻高**，`防低`"), "剑<strong>攻高</strong>，<code>防低</code>");
assert.equal(renderInline("<script>"), "&lt;script&gt;");

const sample = `# 标题

一段正文。

- 甲
- 乙

---

## 小节
`;
const rendered = renderMarkdown(sample);
assert.match(rendered, /<h1>标题<\/h1>/);
assert.match(rendered, /<p>一段正文。<\/p>/);
assert.match(rendered, /<ul><li>甲<\/li><li>乙<\/li><\/ul>/);

const continued = renderMarkdown(`- 对白：
  母亲：路上吃。
  钱子轩：我自己去就行。
`);
assert.match(continued, /<li>对白：<br>母亲：路上吃。<br>钱子轩：我自己去就行。<\/li>/);
assert.match(rendered, /<hr>/);
assert.match(rendered, /<h2>小节<\/h2>/);

const chapter = readFileSync(join(root, "opening-chapter.md"), "utf8");
const script = readFileSync(join(root, "opening-anime-script.md"), "utf8");
const cards = readFileSync(join(root, "character-cards.md"), "utf8");

assert.match(chapter, /我叫钱子轩/);
assert.match(script, /开篇短视频动漫脚本/);
assert.match(cards, /## 钱子轩/);
assert.doesNotMatch(script, /\/cursor\/stores\/self\/docs\//);
assert.doesNotMatch(cards, /\/cursor\/stores\/self\/docs\//);

const page = buildPageHtml();
assert.match(page, /开篇正文/);
assert.match(page, /动漫脚本/);
assert.match(page, /人物卡/);
assert.match(page, /我叫钱子轩/);
assert.match(page, /镜 01/);
assert.match(page, /钱建国/);
assert.match(page, /lang="zh-CN"/);
assert.match(page, /viewport/);

console.log("novel/render.test.mjs OK");
