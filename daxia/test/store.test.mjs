import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { CHARACTER_FIELD_IDS, SECTIONS, seedFields } from "../seed.js";

test("character introductions do not mention an episode", () => {
  const seed = seedFields();
  for (const id of CHARACTER_FIELD_IDS) {
    assert.equal(seed[id].includes("第一集"), false, id);
    assert.equal(seed[id].includes("本集"), false, id);
    assert.equal(seed[id].includes("现行第一集"), false, id);
  }
  assert.match(seed["zhao-changan"], /主角。约十岁/);
});

test("page source has no edit or save controls", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.equal(html.includes("save-btn"), false);
  assert.equal(html.includes("reset-btn"), false);
  assert.equal(html.includes("textarea"), false);
  assert.equal(html.includes("localStorage"), false);
  assert.equal(html.includes("<script"), false);
});

test("html itself contains the notes without JavaScript", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const seed = seedFields();
  assert.match(html, /赵长安/);
  assert.match(html, /主角。约十岁/);
  for (const section of SECTIONS) {
    assert.match(html, new RegExp(`id="${section.id}"`));
    for (const item of section.items) {
      assert.equal(html.includes(item.title), true, item.id);
      assert.equal(html.includes(item.body), true, item.id);
    }
  }
  assert.match(html, /id="timeline"/);
  assert.match(html, /id="synopsis"/);
  assert.equal(html.includes(seed.synopsis), true);
  for (const id of CHARACTER_FIELD_IDS) {
    const start = html.indexOf(`data-field="${id}"`);
    const end = html.indexOf("</p>", start);
    const blurb = html.slice(start, end);
    assert.equal(blurb.includes("第一集"), false, id);
  }
});
