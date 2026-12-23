import assert from "node:assert/strict";
import test from "node:test";

import { seedFields } from "../seed.js";
import { STORAGE_KEY, createNotesStore } from "../store.js";

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    getItem(key) {
      return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null;
    },
    setItem(key, value) {
      data[key] = String(value);
    },
    removeItem(key) {
      delete data[key];
    },
  };
}

test("save then load returns the edited text", () => {
  const storage = memoryStorage();
  const store = createNotesStore(storage);
  const seed = seedFields();

  const edited = {
    ...seed,
    "zhao-changan": "赵长安：测试保存后再读出。",
  };
  store.save(edited);

  const loaded = store.load(seed);
  assert.equal(loaded["zhao-changan"], "赵长安：测试保存后再读出。");
  assert.equal(loaded["sun-changyi"], seed["sun-changyi"]);
  assert.match(storage.getItem(STORAGE_KEY), /测试保存后再读出/);
});

test("load without saved data returns the seed text", () => {
  const store = createNotesStore(memoryStorage());
  const seed = seedFields();
  const loaded = store.load(seed);
  assert.equal(loaded["vegetable-seller"].includes("卖菜老人"), true);
  assert.equal(loaded["undecided-sun-timeline"].includes("仍未定"), true);
});
