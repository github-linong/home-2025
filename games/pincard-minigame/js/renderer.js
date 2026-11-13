// ===== PinCard 小游戏 · Canvas 渲染层 =====
const core = require('./core.js');
const { DIFFS, GALLERY, THEME } = require('./config.js');

let ctx = null;
let W = 0, H = 0, dpr = 1;
let images = [];       // 10 个已加载的 wx Image 对象
let layout = {};

// ---- 视觉状态（瞬态动画） ----
const visual = {
  invalidPiece: null, invalidUntil: 0,
  mergedUntil: 0,
  longPressPiece: null, longPressStart: 0,
  ghost: null,          // { piece, dx, dy } 跟手偏移（逻辑像素）
};

function init(canvas, ctx2d, imgs) {
  ctx = ctx2d;
  images = imgs;
  try {
    const sys = wx.getSystemInfoSync();
    W = sys.windowWidth; H = sys.windowHeight; dpr = sys.pixelRatio || 1;
  } catch (e) { W = 375; H = 667; dpr = 2; }
  canvas.width = Math.floor(W * dpr);
  canvas.height = Math.floor(H * dpr);
  computeLayout();
}

function computeLayout() {
  const M = 16;                 // 边距
  const headerH = 56;           // 标题区高度
  const boardSize = W - M * 2;  // 棋盘正方形边长
  layout = {
    M, headerH,
    boardX: M, boardY: headerH + 6, boardSize,
    hintY: headerH + 6 + boardSize + 12,
    winW: W - 48,
  };
}

// ---- 工具 ----
function roundRectPath(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function cellPx() {
  return layout.boardSize / core.state.N;
}

// 棋盘矩形（供 input 坐标映射）
function boardRect() {
  return { x: layout.boardX, y: layout.boardY, size: layout.boardSize, n: core.state.N };
}

// ---- 视觉状态设置（供 input 调用） ----
function flashInvalid(p) { visual.invalidPiece = p; visual.invalidUntil = Date.now() + 400; }
function flashMerged() { visual.mergedUntil = Date.now() + 600; }
function setLongPress(p) { visual.longPressPiece = p; visual.longPressStart = Date.now(); }
function clearLongPress() { visual.longPressPiece = null; }
function setGhost(piece, dx, dy) { visual.ghost = { piece, dx, dy }; }
function clearGhost() { visual.ghost = null; }

// ---- 主绘制（每帧调用） ----
function draw() {
  if (!ctx) return;
  const s = core.state;
  ctx.save();
  ctx.scale(dpr, dpr);

  // 背景
  ctx.fillStyle = THEME.bg;
  ctx.fillRect(0, 0, W, H);

  drawHeader(s);
  drawBoard(s);
  drawHint(s);
  if (!s.gameActive && s.pieces.length === 1) drawWin(s);

  ctx.restore();
}

function drawHeader(s) {
  // 标题
  ctx.fillStyle = THEME.ink;
  ctx.font = 'bold 22px sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText('拼卡 PinCard', layout.M, layout.headerH / 2);
  // 用时（右上角）
  const elapsed = s.gameActive ? ((Date.now() - s.startTime) / 1000).toFixed(1) + 's' : '0.0s';
  ctx.fillStyle = THEME.ink3;
  ctx.font = '12px sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText('用时', W - layout.M, layout.headerH / 2 - 9);
  ctx.fillStyle = THEME.timer;
  ctx.font = 'bold 15px sans-serif';
  ctx.fillText(elapsed, W - layout.M, layout.headerH / 2 + 10);
  ctx.textAlign = 'left';
}

function drawBoard(s) {
  const { boardX, boardY, boardSize } = layout;
  const cp = cellPx();
  const img = images[s.currentIdx];
  const N = s.N;
  const imgW = img ? img.width : N;
  const imgH = img ? img.height : N;

  // 棋盘底
  roundRectPath(boardX, boardY, boardSize, boardSize, 14);
  ctx.fillStyle = '#fafbfd';
  ctx.fill();
  ctx.strokeStyle = THEME.line;
  ctx.lineWidth = 1;
  ctx.stroke();

  // 逐块逐 cell 绘制
  for (const p of s.pieces) {
    for (const cell of p.cells) {
      const pos = core.pieceCellAt(p, cell);
      const dx = boardX + pos.c * cp;
      const dy = boardY + pos.r * cp;
      // 幽灵态：被拖块的原 cell 淡出
      let alpha = 1;
      if (visual.ghost && visual.ghost.piece === p) alpha = 0.25;

      ctx.save();
      ctx.globalAlpha = alpha;
      if (img) {
        // 图片切片：内容坐标 (cc, cr) → 源矩形
        const sw = imgW / N, sh = imgH / N;
        const sx = pos.cc * sw, sy = pos.cr * sh;
        try {
          ctx.drawImage(img, sx, sy, sw, sh, dx, dy, cp, cp);
        } catch (e) { /* 图片未就绪时忽略 */ }
      } else {
        ctx.fillStyle = '#e6e8f2';
        ctx.fillRect(dx, dy, cp, cp);
      }
      // 选中高亮 / invalid / merged 边框
      if (p === s.selected) {
        ctx.strokeStyle = THEME.secondary;
        ctx.lineWidth = 3;
        ctx.strokeRect(dx + 1, dy + 1, cp - 2, cp - 2);
      }
      if (visual.invalidPiece === p && Date.now() < visual.invalidUntil) {
        ctx.strokeStyle = '#ff3b30';
        ctx.lineWidth = 3;
        ctx.strokeRect(dx + 1, dy + 1, cp - 2, cp - 2);
      }
      if (Date.now() < visual.mergedUntil) {
        ctx.strokeStyle = 'rgba(255,167,38,0.85)';
        ctx.lineWidth = 3;
        ctx.strokeRect(dx + 1, dy + 1, cp - 2, cp - 2);
      }
      ctx.restore();

      // 接缝：同块内相邻 cell 不画
      const connT = core.isConnected(p, cell, 'T'), connR = core.isConnected(p, cell, 'R');
      const connB = core.isConnected(p, cell, 'B'), connL = core.isConnected(p, cell, 'L');
      ctx.strokeStyle = THEME.seam;
      ctx.lineWidth = 2;
      if (!connT) line(dx, dy, dx + cp, dy);
      if (!connB) line(dx, dy + cp, dx + cp, dy + cp);
      if (!connL) line(dx, dy, dx, dy + cp);
      if (!connR) line(dx + cp, dy, dx + cp, dy + cp);
    }
  }

  // 幽灵块：跟手预览
  if (visual.ghost) drawGhost(visual.ghost, img, imgW, imgH, N, cp);

  // 长按倒计时边框
  if (visual.longPressPiece && Date.now() - visual.longPressStart < 500) {
    const prog = (Date.now() - visual.longPressStart) / 500;
    const p = visual.longPressPiece;
    let minR = 1e9, minC = 1e9, maxR = -1, maxC = -1;
    for (const cell of p.cells) {
      const pos = core.pieceCellAt(p, cell);
      if (pos.r < minR) minR = pos.r; if (pos.c < minC) minC = pos.c;
      if (pos.r > maxR) maxR = pos.r; if (pos.c > maxC) maxC = pos.c;
    }
    const gx = boardX + minC * cp, gy = boardY + minR * cp;
    const gw = (maxC - minC + 1) * cp, gh = (maxR - minR + 1) * cp;
    ctx.strokeStyle = 'rgba(255,167,38,0.9)';
    ctx.lineWidth = 2 + 4 * prog;
    ctx.strokeRect(gx, gy, gw, gh);
  }
}

function drawGhost(ghost, img, imgW, imgH, N, cp) {
  const { boardX, boardY } = layout;
  for (const cell of ghost.piece.cells) {
    const pos = core.pieceCellAt(ghost.piece, cell);
    const dx = boardX + pos.c * cp + ghost.dx;
    const dy = boardY + pos.r * cp + ghost.dy;
    ctx.save();
    ctx.globalAlpha = 0.9;
    if (img) {
      const sw = imgW / N, sh = imgH / N;
      const sx = pos.cc * sw, sy = pos.cr * sh;
      try { ctx.drawImage(img, sx, sy, sw, sh, dx, dy, cp, cp); } catch (e) {}
    }
    ctx.strokeStyle = THEME.primary;
    ctx.lineWidth = 3;
    ctx.strokeRect(dx + 1, dy + 1, cp - 2, cp - 2);
    ctx.restore();
  }
}

function line(x1, y1, x2, y2) {
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
}

function drawHint(s) {
  ctx.fillStyle = THEME.ink3;
  ctx.font = '12px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('长按多格块 0.5 秒拆散 · 拖动移动 · 点击交换', W / 2, layout.hintY + 16);
  ctx.textAlign = 'left';
}

// ---- 胜利弹窗 ----
function winButtons() {
  const bw = (layout.winW - 24) / 2;
  const boxH = 260;
  const bx = (W - layout.winW) / 2;
  const by = (H - boxH) / 2;
  const btnY = by + boxH - 60;
  return {
    again: { x: bx + 12, y: btnY, w: bw, h: 44 },
    next:  { x: bx + 12 + bw + 12, y: btnY, w: bw, h: 44 },
  };
}

function drawWin(s) {
  // 遮罩
  ctx.fillStyle = 'rgba(35,40,56,0.45)';
  ctx.fillRect(0, 0, W, H);

  const bw = (layout.winW - 24) / 2;
  const boxH = 260;
  const bx = (W - layout.winW) / 2;
  const by = (H - boxH) / 2;

  // 卡片
  roundRectPath(bx, by, layout.winW, boxH, 24);
  ctx.fillStyle = THEME.card;
  ctx.fill();
  ctx.strokeStyle = THEME.line;
  ctx.lineWidth = 1;
  ctx.stroke();

  // 标题 + 星级
  ctx.textAlign = 'center';
  ctx.fillStyle = THEME.ink;
  ctx.font = 'bold 22px sans-serif';
  ctx.fillText('拼好了！', W / 2, by + 44);

  const stars = s.save.stars[s.currentIdx] || 0;
  let starStr = '';
  for (let i = 0; i < 3; i++) starStr += i < stars ? '★' : '☆';
  ctx.fillStyle = THEME.amber;
  ctx.font = '34px sans-serif';
  ctx.fillText(starStr, W / 2, by + 86);

  // 结算
  const elapsed = ((Date.now() - s.startTime) / 1000).toFixed(1);
  ctx.fillStyle = THEME.primary;
  ctx.font = 'bold 24px sans-serif';
  ctx.fillText(`${s.moves} 步 / ${elapsed}s`, W / 2, by + 122);

  const d = core.cardDiff(s.currentIdx);
  ctx.fillStyle = THEME.ink2;
  ctx.font = '13px sans-serif';
  ctx.fillText(stars === 3 ? `完美！${d.label} ${d.s3} 步内三星` : `三星线：${d.s3} 步，再快一点`, W / 2, by + 152);

  const btns = winButtons();
  // 再来一局
  roundRectPath(btns.again.x, btns.again.y, btns.again.w, btns.again.h, 12);
  ctx.fillStyle = THEME.card;
  ctx.strokeStyle = THEME.line;
  ctx.lineWidth = 1;
  ctx.fill(); ctx.stroke();
  ctx.fillStyle = THEME.ink2;
  ctx.font = 'bold 14px sans-serif';
  ctx.fillText('再来一局', btns.again.x + btns.again.w / 2, btns.again.y + btns.again.h / 2 + 1);

  // 下一张（有下一关才显示）
  const hasNext = s.currentIdx + 1 < s.save.unlocked;
  if (hasNext) {
    roundRectPath(btns.next.x, btns.next.y, btns.next.w, btns.next.h, 12);
    const g = ctx.createLinearGradient(btns.next.x, 0, btns.next.x + btns.next.w, 0);
    g.addColorStop(0, THEME.primary); g.addColorStop(1, THEME.primary2);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.fillText('下一张 →', btns.next.x + btns.next.w / 2, btns.next.y + btns.next.h / 2 + 1);
  }
  ctx.textAlign = 'left';
}

module.exports = {
  init, draw, boardRect, winButtons,
  flashInvalid, flashMerged, setLongPress, clearLongPress, setGhost, clearGhost,
};
