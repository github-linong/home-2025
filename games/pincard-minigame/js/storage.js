// ===== PinCard 小游戏 · 本地存档（wx.storage） =====
const { SAVE_KEY } = require('./config.js');

function loadSave() {
  try {
    const raw = wx.getStorageSync(SAVE_KEY);
    if (raw) {
      const s = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (s && s.unlocked) {
        // 迁移旧格式：stars[idx] 可能是 {easy:3, normal:2}，取最大值数字
        if (s.stars && typeof s.stars === 'object') {
          for (const k in s.stars) {
            const v = s.stars[k];
            if (v && typeof v === 'object') {
              let mx = 0;
              for (const dk in v) if (typeof v[dk] === 'number' && v[dk] > mx) mx = v[dk];
              s.stars[k] = mx;
            }
          }
        }
        return s;
      }
    }
  } catch (e) {}
  return { unlocked: 1, stars: {} };
}

function persist(save) {
  try { wx.setStorageSync(SAVE_KEY, save); } catch (e) {}
}

module.exports = { loadSave, persist };
