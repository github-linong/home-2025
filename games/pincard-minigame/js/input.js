// ===== PinCard 小游戏 · 触摸交互层 =====
const core = require('./core.js');
const renderer = require('./renderer.js');
const { LONG_PRESS_MS } = require('./config.js');

let dragOriginX = 0, dragOriginY = 0;
let didDrag = false;
let longPressTimer = null;

function winVisible() {
  const s = core.state;
  return !s.gameActive && s.pieces.length === 1;
}

// 屏幕坐标 → 棋盘格 → piece
function pieceAt(x, y) {
  const br = renderer.boardRect();
  if (x < br.x || y < br.y || x > br.x + br.size || y > br.y + br.size) return null;
  const cp = br.size / br.n;
  const c = Math.floor((x - br.x) / cp);
  const r = Math.floor((y - br.y) / cp);
  if (c < 0 || r < 0 || c >= br.n || r >= br.n) return null;
  const occ = core.occupiedMatrix();
  return occ[r * br.n + c];
}

function inRect(x, y, r) { return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h; }

function hitWinBtn(x, y) {
  const btns = renderer.winButtons();
  if (inRect(x, y, btns.again)) return 'again';
  const s = core.state;
  const hasNext = s.currentIdx + 1 < s.save.unlocked;
  if (hasNext && inRect(x, y, btns.next)) return 'next';
  return null;
}

function newGame() { core.newGame(); }

function nextCard() {
  const s = core.state;
  if (s.currentIdx + 1 < s.save.unlocked) core.selectImage(s.currentIdx + 1);
  else core.newGame();
}

function onTouchStart(e) {
  const t = e.touches[0];
  const x = t.clientX, y = t.clientY;

  // 胜利弹窗：只响应按钮，遮罩吞掉其它触摸
  if (winVisible()) {
    const btn = hitWinBtn(x, y);
    if (btn === 'again') newGame();
    else if (btn === 'next') nextCard();
    return;
  }

  const s = core.state;
  if (!s.gameActive) return;
  const p = pieceAt(x, y);
  if (!p) return;

  s.dragPiece = p;
  dragOriginX = x; dragOriginY = y;
  didDrag = false;
  s.cellPx = renderer.boardRect().size / s.N || 1;
  renderer.clearGhost();
  console.log('[PinCard] 按下', { 块: core.pieceLabel(p), cells: p.cells.length, 位置: p.pr + ',' + p.pc });

  if (longPressTimer) clearTimeout(longPressTimer);
  if (p.cells.length > 1) {
    renderer.setLongPress(p);
    longPressTimer = setTimeout(() => {
      longPressTimer = null;
      if (s.dragPiece === p) {
        console.log('[PinCard] 长达到时·拆散', { 块: core.pieceLabel(p) });
        core.dispersePiece(p);
        s.dragPiece = null;
        didDrag = true;
        renderer.clearGhost();
        renderer.clearLongPress();
      }
    }, LONG_PRESS_MS);
  }
}

function onTouchMove(e) {
  const s = core.state;
  if (!s.dragPiece) return;
  const t = e.touches[0];
  const totalDx = t.clientX - dragOriginX;
  const totalDy = t.clientY - dragOriginY;
  if (!didDrag && Math.hypot(totalDx, totalDy) > 10) {
    didDrag = true;
    if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; renderer.clearLongPress(); }
  }
  if (didDrag) {
    renderer.setGhost(s.dragPiece, totalDx, totalDy);
  }
}

function onTouchEnd(e) {
  const s = core.state;
  if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; }
  renderer.clearLongPress();
  if (!s.dragPiece) return;
  const p = s.dragPiece;
  s.dragPiece = null;
  renderer.clearGhost();

  if (!didDrag) {
    const res = core.handleClick(p);
    if (res.type === 'invalid') renderer.flashInvalid(res.piece);
    return;
  }

  const t = e.changedTouches[0];
  const totalDx = t.clientX - dragOriginX;
  const totalDy = t.clientY - dragOriginY;
  console.log('[PinCard] 松手落位开始', { 块: core.pieceLabel(p), 位移px: totalDx.toFixed(1) + ',' + totalDy.toFixed(1) });

  let mergedAny = false;
  if (p.cells.length === 1) {
    if (core.settleSingle(p, totalDx, totalDy)) s.moves++;
  } else {
    let guard = 0;
    let dx = totalDx, dy = totalDy;
    while ((Math.abs(dx) > s.cellPx * 0.5 || Math.abs(dy) > s.cellPx * 0.5) && guard++ < 100) {
      const dr = Math.abs(dy) > Math.abs(dx) ? (dy > 0 ? 1 : -1) : 0;
      const dc = dr === 0 ? (dx > 0 ? 1 : -1) : 0;
      if (!core.tryMove(p, dr, dc)) break;
      s.moves++;
      dx -= dc * s.cellPx;
      dy -= dr * s.cellPx;
    }
  }
  if (core.tryMergeAll() > 0) { mergedAny = true; renderer.flashMerged(); }
  core.checkWin();
}

function onTouchCancel() {
  const s = core.state;
  if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; }
  renderer.clearLongPress();
  s.dragPiece = null;
  renderer.clearGhost();
}

function bind() {
  wx.onTouchStart(onTouchStart);
  wx.onTouchMove(onTouchMove);
  wx.onTouchEnd(onTouchEnd);
  wx.onTouchCancel(onTouchCancel);
}

module.exports = { bind, newGame, nextCard };
