# PinCard 拼卡 · 微信小游戏

把 lilnong.top 资料库里的网页拼图游戏 **PinCard v0.12.0**（「网格挤压合并」玩法）移植为微信小游戏。

## 玩法

- 拖动拼块移动；单格块松手落到目标格（空格→滑动 / 单格→交换 / 多格→挤压或拆散）
- 长按多格块 0.5 秒拆散
- 点击两块（单↔单）直接交换
- 相邻且内容相邻的块自动合并，拼成完整一图即过关
- 10 关 · 3 阶递进难度：1-3 关 3×3 入门 / 4-8 关 4×4 标准 / 9-10 关 4×4 盲拼
- 三星门槛按步数判定，通关解锁下一关，进度本地存档

## 目录结构

```
pincard-minigame/
├── game.js              # 入口：建画布、预加载图片、注入存档、启动主循环
├── game.json            # 竖屏配置
├── project.config.json  # 微信开发者工具项目配置（appid 需替换）
├── package.json         # {"type":"commonjs"}（供 Node 单测，小游戏运行不受影响）
├── js/
│   ├── config.js        # 常量：难度、图库元数据、主题色
│   ├── core.js          # 核心算法（纯逻辑，无 wx/DOM 依赖，可 Node 单测）
│   ├── storage.js       # 本地存档（wx.storage）
│   ├── renderer.js      # Canvas 2D 渲染（图片切片 / UI / 胜利弹窗）
│   └── input.js         # 触摸交互（长按拆散 / 拖动 / 点击交换）
└── images/              # 10 张关卡图（0.jpg ~ 9.jpg）
```

## 如何运行

1. 打开 **微信开发者工具** → 导入项目 → 选择 `games/pincard-minigame` 目录。
2. `project.config.json` 里的 `appid` 当前是占位的 `touristappid`，**替换成你自己的小游戏 AppID**（真机预览 / 发布必需；仅本地模拟可用测试号）。
3. 编译即可玩。核心算法可用 Node 单测验证：

```bash
node /tmp/pincard-core-test.js      # 17 用例（难度/移动/合并/拆散/判胜/星级）
```

## 移植说明

| 层 | 网页版（HTML） | 小游戏版 |
|---|---|---|
| 核心算法 | `tryMove / settleSingle / tryMergeAll / dispersePiece / calcStars ...` | `js/core.js` 照搬（纯逻辑，`state` 对象化） |
| 渲染 | `tile` div + `backgroundImage/Position/Size` 切片 | Canvas `drawImage` 9 参切片 |
| 交互 | pointer 事件 + DOM 幽灵块 | `wx.onTouch*` + 幽灵块 canvas 重绘 |
| 存档 | `localStorage` | `wx.setStorageSync/getStorageSync` |
| 素材 | 10 张 base64 内联 | `images/*.jpg` |

核心算法已通过 Node 单测（17/17）与 mock smoke test 验证，与网页版行为一致。
