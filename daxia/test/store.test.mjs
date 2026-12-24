import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { CHARACTER_FIELD_IDS, seedFields } from "../seed.js";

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
  const app = readFileSync(new URL("../app.js", import.meta.url), "utf8");
  assert.equal(html.includes("save-btn"), false);
  assert.equal(html.includes("reset-btn"), false);
  assert.equal(html.includes("textarea"), false);
  assert.equal(app.includes("localStorage"), false);
  assert.equal(app.includes("createNotesStore"), false);
});
