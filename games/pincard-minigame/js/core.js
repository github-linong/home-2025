// ===== PinCard 小游戏 · 核心算法（纯逻辑，无 wx/DOM 依赖，可 Node 单测） =====
const { DIFFS, GALLERY, LONG_PRESS_MS } = require('./config.js');

// ---- 状态 ----
const state = {
  currentIdx: 0,          // 当前关卡
  N: 4,                   // 棋盘边长（格数）
  pieces: [],             // 块：{ cells:[{r,c}], pr, pc, cr0, cc0 }
  moves: 0,
  gameActive: false,
  startTime: 0,
  cellPx: 1,              // 单格像素（由 input 层按 canvas 尺寸更新）
  selected: null,         // 点击选中的块
  dragPiece: null,        // 正在拖动的块
  save: { unlocked: 1, stars: {} },
};

let _persist = null;      // 存档写入回调（由 game.js 注入 storage.persist）

function setPersist(fn) { _persist = fn; }
function setSave(s) { state.save = s; }

// ---- 难度 ----
function cardDiff(idx) {
  if (idx <= 2) return DIFFS.easy;
  if (idx <= 7) return DIFFS.normal;
  if (idx <= 9) return DIFFS.blind;
  return DIFFS.normal;
}

// ---- 工具 ----
function shuffleArr(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// 检测初始排列是否已有相邻拼块（避免开局就并合）
function detectInitialMerge(perm, n) {
  const posOf = new Array(n * n);
  perm.forEach((v, idx) => { posOf[v] = idx; });
  for (let v = 0; v < n * n; v++) {
    if (v + 1 < n * n && Math.floor((v + 1) / n) === Math.floor(v / n)) {
      const p1 = posOf[v], p2 = posOf[v + 1];
      if (p2 === p1 + 1 && Math.floor(p2 / n) === Math.floor(p1 / n)) return true;
    }
    if (v + n < n * n && posOf[v + n] === posOf[v] + n) return true;
  }
  return false;
}

function pieceCellAt(p, cell) {
  return { r: p.pr + cell.r, c: p.pc + cell.c, cr: p.cr0 + cell.r, cc: p.cc0 + cell.c };
}

function isConnected(p, cell, dir) {
  const nr = cell.r + (dir === 'T' ? -1 : dir === 'B' ? 1 : 0);
  const nc = cell.c + (dir === 'L' ? -1 : dir === 'R' ? 1 : 0);
  return p.cells.some(c => c.r === nr && c.c === nc);
}

function occupiedMatrix() {
  const occ = new Array(state.N * state.N).fill(null);
  for (const p of state.pieces) {
    for (const cell of p.cells) {
      const pos = pieceCellAt(p, cell);
      occ[pos.r * state.N + pos.c] = p;
    }
  }
  return occ;
}

function pieceLabel(p) {
  return `#${p.cr0 * state.N + p.cc0 + 1}` + (p.cells.length > 1 ? `(x${p.cells.length})` : '');
}

// ---- 新局 ----
function newGame() {
  const d = cardDiff(state.currentIdx);
  state.N = d.rows;
  let perm, tries = 0;
  do { perm = shuffleArr([...Array(state.N * state.N).keys()]); tries++; } while (detectInitialMerge(perm, state.N) && tries < 200);
  state.pieces = [];
  for (let r = 0; r < state.N; r++) {
    for (let c = 0; c < state.N; c++) {
      const p = perm[r * state.N + c];
      state.pieces.push({ cells: [{ r: 0, c: 0 }], pr: Math.floor(p / state.N), pc: p % state.N, cr0: r, cc0: c });
    }
  }
  state.moves = 0;
  state.dragPiece = null;
  state.selected = null;
  state.startTime = Date.now();
  state.gameActive = true;
}

function selectImage(i) {
  const idx = ((i % GALLERY.length) + GALLERY.length) % GALLERY.length;
  if (idx >= state.save.unlocked) return false;
  state.currentIdx = idx;
  newGame();
  return true;
}

// ---- 挤压移动（平移一格，把挡路单节点挤到腾出的格） ----
function tryMove(p, dr, dc) {
  if (dr === 0 && dc === 0) return false;
  const occ = occupiedMatrix();
  const conflicts = [];
  for (const cell of p.cells) {
    const nr = p.pr + cell.r + dr, nc = p.pc + cell.c + dc;
    if (nr < 0 || nc < 0 || nr >= state.N || nc >= state.N) {
      console.log('[PinCard] tryMove 越界', { 块: pieceLabel(p), 方向: dr + ',' + dc, 从: p.pr + ',' + p.pc });
      return false;
    }
    const op = occ[nr * state.N + nc];
    if (op && op !== p) conflicts.push({ r: nr, c: nc, piece: op });
  }
  if (conflicts.length === 0) {
    p.pr += dr; p.pc += dc;
    console.log('[PinCard] tryMove 滑动到空格', { 块: pieceLabel(p), 方向: dr + ',' + dc, 到: p.pr + ',' + p.pc });
    return true;
  }
  const newSet = new Set(p.cells.map(cell => `${p.pr + cell.r + dr},${p.pc + cell.c + dc}`));
  const freed = [];
  for (const cell of p.cells) {
    const r = p.pr + cell.r, c = p.pc + cell.c;
    if (!newSet.has(`${r},${c}`)) freed.push({ r, c });
  }
  if (conflicts.length !== freed.length) {
    console.log('[PinCard] tryMove 失败·冲突数≠腾出数', { 块: pieceLabel(p), 方向: dr + ',' + dc, 冲突数: conflicts.length, 腾出数: freed.length, 冲突块: conflicts.map(c => pieceLabel(c.piece)) });
    return false;
  }
  for (const cf of conflicts) {
    if (cf.piece.cells.length !== 1) {
      console.log('[PinCard] tryMove 失败·挡路块非单节点', { 块: pieceLabel(p), 挡路块: pieceLabel(cf.piece) });
      return false;
    }
  }
  p.pr += dr; p.pc += dc;
  for (let i = 0; i < conflicts.length; i++) {
    const sp = conflicts[i].piece;
    sp.pr = freed[i].r; sp.pc = freed[i].c;
  }
  console.log('[PinCard] tryMove 成功', { 块: pieceLabel(p), 方向: dr + ',' + dc, 到: p.pr + ',' + p.pc, 挤压了: conflicts.map(c => pieceLabel(c.piece)) });
  return true;
}

// ---- 单格块一次性落位 ----
function settleSingle(p, dx, dy) {
  const stepsC = Math.round(dx / state.cellPx);
  const stepsR = Math.round(dy / state.cellPx);
  if (stepsR === 0 && stepsC === 0) {
    console.log('[PinCard] 落位·位移不足半格', { 块: pieceLabel(p) });
    return false;
  }
  const tr = p.pr + stepsR, tc = p.pc + stepsC;
  if (tr < 0 || tc < 0 || tr >= state.N || tc >= state.N) {
    console.log('[PinCard] 落位·越界', { 块: pieceLabel(p), 目标: tr + ',' + tc });
    return false;
  }
  const occ = occupiedMatrix();
  const target = occ[tr * state.N + tc];
  if (!target) {
    console.log('[PinCard] 落位·滑动到空格', { 块: pieceLabel(p), 从: p.pr + ',' + p.pc, 到: tr + ',' + tc });
    p.pr = tr; p.pc = tc;
    return true;
  }
  if (target.cells.length === 1) {
    const tmpR = p.pr, tmpC = p.pc;
    p.pr = target.pr; p.pc = target.pc;
    target.pr = tmpR; target.pc = tmpC;
    console.log('[PinCard] 落位·交换', { 块: pieceLabel(p) + '@' + p.pr + ',' + p.pc, 与: pieceLabel(target) + '@' + target.pr + ',' + target.pc });
    return true;
  }
  const dR = Math.abs(stepsR) >= Math.abs(stepsC) ? (stepsR > 0 ? 1 : -1) : 0;
  const dC = dR === 0 ? (stepsC > 0 ? 1 : -1) : 0;
  if (canShiftPiece(target, dR, dC, p)) {
    target.pr += dR; target.pc += dC;
    p.pr = tr; p.pc = tc;
    console.log('[PinCard] 落位·挤压多格块', { 块: pieceLabel(p) + '@' + p.pr + ',' + p.pc, 挤开了: pieceLabel(target) + '→' + target.pr + ',' + target.pc, 方向: dR + ',' + dC });
    return true;
  }
  const newPieces = target.cells.map(cell => ({
    cells: [{ r: 0, c: 0 }],
    pr: target.pr + cell.r,
    pc: target.pc + cell.c,
    cr0: target.cr0 + cell.r,
    cc0: target.cc0 + cell.c,
  }));
  state.pieces = state.pieces.filter(x => x !== target).concat(newPieces);
  const Q = newPieces.find(q => q.pr === tr && q.pc === tc);
  if (!Q) {
    console.log('[PinCard] 落位·拆散后未找到目标单格', { 块: pieceLabel(p), 目标: tr + ',' + tc });
    return false;
  }
  const tmpR = p.pr, tmpC = p.pc;
  p.pr = tr; p.pc = tc;
  Q.pr = tmpR; Q.pc = tmpC;
  console.log('[PinCard] 落位·拆散并交换', { 块: pieceLabel(p) + '@' + p.pr + ',' + p.pc, 拆散了: pieceLabel(target), 与单格: pieceLabel(Q) + '@' + Q.pr + ',' + Q.pc });
  return true;
}

function canShiftPiece(M, dR, dC, p) {
  if (dR === 0 && dC === 0) return false;
  const occ = occupiedMatrix();
  for (const cell of M.cells) {
    const nr = M.pr + cell.r + dR, nc = M.pc + cell.c + dC;
    if (nr < 0 || nc < 0 || nr >= state.N || nc >= state.N) return false;
    const op = occ[nr * state.N + nc];
    if (op && op !== M && op !== p) return false;
  }
  return true;
}

// ---- 合并 ----
function canMerge(A, B) {
  for (const ca of A.cells) {
    for (const cb of B.cells) {
      const acr = A.cr0 + ca.r, acc = A.cc0 + ca.c;
      const bcr = B.cr0 + cb.r, bcc = B.cc0 + cb.c;
      const apr = A.pr + ca.r, apc = A.pc + ca.c;
      const bpr = B.pr + cb.r, bpc = B.pc + cb.c;
      if (bcr === acr && bcc === acc + 1 && bpr === apr && bpc === apc + 1) return true;
      if (bcr === acr && bcc === acc - 1 && bpr === apr && bpc === apc - 1) return true;
      if (bcr === acr + 1 && bcc === acc && bpr === apr + 1 && bpc === apc) return true;
      if (bcr === acr - 1 && bcc === acc && bpr === apr - 1 && bpc === apc) return true;
    }
  }
  return false;
}

function mergeInto(A, B) {
  for (const cb of B.cells) {
    const br = B.pr + cb.r, bc = B.pc + cb.c;
    A.cells.push({ r: br - A.pr, c: bc - A.pc });
  }
  state.pieces = state.pieces.filter(p => p !== B);
}

function tryMergeAll() {
  let merged = 0;
  let again = true;
  const mergedPairs = [];
  while (again) {
    again = false;
    outer:
    for (const A of state.pieces) {
      for (const B of state.pieces) {
        if (A === B) continue;
        if (canMerge(A, B)) {
          mergedPairs.push(pieceLabel(A) + '+' + pieceLabel(B));
          mergeInto(A, B);
          merged++;
          again = true;
          break outer;
        }
      }
    }
  }
  if (merged > 0) console.log('[PinCard] 合并', { 对: mergedPairs });
  return merged;
}

// ---- 拆散 ----
function dispersePiece(p) {
  if (p.cells.length <= 1) return;
  console.log('[PinCard] 拆散', { 块: pieceLabel(p), 拆成: p.cells.length, 位置: p.pr + ',' + p.pc });
  const newPieces = p.cells.map(cell => ({
    cells: [{ r: 0, c: 0 }],
    pr: p.pr + cell.r,
    pc: p.pc + cell.c,
    cr0: p.cr0 + cell.r,
    cc0: p.cc0 + cell.c,
  }));
  state.pieces = state.pieces.filter(x => x !== p).concat(newPieces);
  state.moves++;
}

// ---- 点击交换（返回动作类型，视觉由 renderer 处理） ----
function handleClick(p) {
  if (!state.selected) {
    state.selected = p;
    console.log('[PinCard] 点击选中', { 块: pieceLabel(p) });
    return { type: 'select' };
  }
  if (state.selected === p) {
    console.log('[PinCard] 点击取消', { 块: pieceLabel(p) });
    state.selected = null;
    return { type: 'deselect' };
  }
  if (state.selected.cells.length !== 1 || p.cells.length !== 1) {
    console.log('[PinCard] 点击拒绝·非单↔单', { 选中: pieceLabel(state.selected), 目标: pieceLabel(p) });
    return { type: 'invalid', piece: p };
  }
  const A = state.selected;
  state.selected = null;
  const tmpPr = A.pr, tmpPc = A.pc;
  A.pr = p.pr; A.pc = p.pc;
  p.pr = tmpPr; p.pc = tmpPc;
  console.log('[PinCard] 点击交换', { A: pieceLabel(A) + '@' + A.pr + ',' + A.pc, B: pieceLabel(p) + '@' + p.pr + ',' + p.pc });
  state.moves++;
  const merged = tryMergeAll();
  const win = checkWin();
  return { type: 'swap', merged: merged > 0, win };
}

// ---- 胜负 + 星级 + 解锁 ----
function calcStars(s) {
  const d = cardDiff(state.currentIdx);
  if (s <= d.s3) return 3;
  if (s <= d.s2) return 2;
  return 1;
}

function checkWin() {
  if (state.pieces.length !== 1) return null;
  state.gameActive = false;
  const elapsed = ((Date.now() - state.startTime) / 1000).toFixed(1);
  const stars = calcStars(state.moves);
  const prev = state.save.stars[state.currentIdx] || 0;
  if (stars > prev) state.save.stars[state.currentIdx] = stars;
  let unlockedNew = false;
  if (state.currentIdx + 1 < GALLERY.length && state.save.unlocked < state.currentIdx + 2) {
    state.save.unlocked = state.currentIdx + 2;
    unlockedNew = true;
  }
  if (_persist) _persist(state.save);
  return { stars, moves: state.moves, elapsed, unlockedNew };
}

module.exports = {
  state,
  setPersist, setSave,
  cardDiff, shuffleArr, detectInitialMerge,
  pieceCellAt, isConnected, occupiedMatrix, pieceLabel,
  tryMove, settleSingle, canShiftPiece, canMerge, mergeInto, tryMergeAll,
  dispersePiece, handleClick, calcStars, checkWin,
  newGame, selectImage,
};
