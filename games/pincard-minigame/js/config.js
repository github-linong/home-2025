// ===== PinCard 小游戏 · 配置与常量 =====
// 难度：每关绑死，1-3 入门(3×3) / 4-8 标准(4×4) / 9-10 盲拼(4×4 无编号)
const DIFFS = {
  easy:   { label: '3×3 入门', rows: 3, cols: 3, s3: 8,  s2: 14 },
  normal: { label: '4×4 标准', rows: 4, cols: 4, s3: 25, s2: 40 },
  blind:  { label: '4×4 盲拼', rows: 4, cols: 4, s3: 30, s2: 46, noNums: true },
};

// 图库元数据（图片文件在 images/ 目录，按索引对应 0.jpg ~ 9.jpg）
const GALLERY = [
  { name: '画中仙',     cat: '古风美男', src: 'images/0.jpg' },
  { name: '竹林侠客',   cat: '古风美男', src: 'images/1.jpg' },
  { name: '月下剑客',   cat: '古风美男', src: 'images/2.jpg' },
  { name: '雨夜禁欲',   cat: '斩女帅男', src: 'images/3.jpg' },
  { name: '阳光男友',   cat: '斩女帅男', src: 'images/4.jpg' },
  { name: '运动荷尔蒙', cat: '斩女帅男', src: 'images/5.jpg' },
  { name: '国潮少女',   cat: '潮玩盲盒', src: 'images/6.jpg' },
  { name: '国潮少年',   cat: '潮玩盲盒', src: 'images/7.jpg' },
  { name: '小狐仙',     cat: '潮玩盲盒', src: 'images/8.jpg' },
  { name: '拼卡艺术图', cat: '默认',     src: 'images/9.jpg' },
];

const VER = '0.12.0';
const LONG_PRESS_MS = 500;
const SAVE_KEY = 'pincard-save-v1';

// 主题色（明快卡片风）
const THEME = {
  bg: '#f3f4fb',
  card: '#ffffff',
  ink: '#2b2f4a',
  ink2: '#565a80',
  ink3: '#8a8fb0',
  line: '#e6e8f2',
  primary: '#ff5d73',
  primary2: '#ff8a4c',
  secondary: '#7c5cff',
  amber: '#ffa726',
  timer: '#2f7ef7',
  seam: 'rgba(255,255,255,0.92)',
};

module.exports = { DIFFS, GALLERY, VER, LONG_PRESS_MS, SAVE_KEY, THEME };
