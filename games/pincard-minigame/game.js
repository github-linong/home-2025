// ===== PinCard 小游戏 · 入口 =====
const core = require('./js/core.js');
const storage = require('./js/storage.js');
const renderer = require('./js/renderer.js');
const input = require('./js/input.js');
const { GALLERY } = require('./js/config.js');

// 主画布
const canvas = wx.createCanvas();
const ctx = canvas.getContext('2d');

// 预加载全部 10 张图
const images = [];
let loaded = 0, failed = 0;
function onImgDone() {
  loaded++;
  if (loaded + failed >= GALLERY.length) startGame();
}

GALLERY.forEach((item, i) => {
  const img = wx.createImage();
  img.onload = onImgDone;
  img.onerror = () => { failed++; onImgDone(); };
  img.src = item.src;
  images[i] = img;
});

function startGame() {
  // 存档注入
  const save = storage.loadSave();
  if (save.unlocked > GALLERY.length) save.unlocked = GALLERY.length;
  core.setSave(save);
  core.setPersist(storage.persist);

  // 渲染 + 交互初始化
  renderer.init(canvas, ctx, images);
  input.bind();

  // 进入当前进度关卡
  core.selectImage(Math.min(save.unlocked - 1, GALLERY.length - 1));

  // 主循环
  function loop() {
    renderer.draw();
    requestAnimationFrame(loop);
  }
  loop();
}
