# 钱子轩 · 开篇阅读

本目录保存开篇三份文稿，以及一个无需登录的静态阅读页。

## 文件

| 文件 | 内容 |
|------|------|
| `opening-chapter.md` | 开篇正文 |
| `opening-anime-script.md` | 动漫脚本 |
| `character-cards.md` | 人物卡 |
| `index.html` | 阅读页（由 `build.mjs` 根据上面三份 Markdown 生成） |

## 本地打开

在仓库根目录执行：

```bash
node novel/build.mjs
python3 -m http.server 8765 --directory novel
```

浏览器打开：<http://127.0.0.1:8765/>

页面顶部可切换「开篇正文」「动漫脚本」「人物卡」。手机和电脑都可阅读。

也可以直接用浏览器打开 `novel/index.html`。若只改了 Markdown，先重新运行 `node novel/build.mjs`。

## 测试

```bash
node novel/render.test.mjs
```
