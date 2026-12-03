# 视觉交接 · 账号簿 Ledger

单页 PWA，零依赖原生 JS（无构建、无框架、无网络字体、无图标库）。视觉层集中在 `styles.css` 一个文件，另有少量颜色写在 `app.js` 生成的 HTML 里。交接目标：**只改视觉，不动数据层与加密/同步逻辑**。

---

## 1. 文件地图

| 文件 | 职责 | 能否改 |
|---|---|---|
| `ledger/styles.css` | 全部样式、设计 token、断点、动画 | **主战场，随便改** |
| `ledger/index.html` | 页面结构、顶栏内联 SVG 图标、CSP meta | 可改结构与图标，CSP 不能放宽 |
| `ledger/app.js` | 渲染 HTML 片段（含内联颜色）、关系图连线、主题切换、toast | 只改视觉相关行，见 §5 耦合点 |
| `ledger/manifest.webmanifest` | PWA 名称、配色、图标 | 可改 theme/background color |
| `ledger/sw.js` | 离线缓存 | 改任何 shell 文件后必须 bump `CACHE` |
| `ledger/backup-crypto.js` | 加密备份 | **禁止改动** |
| `ledger/sync.js` | Gist / WebDAV 同步 | **禁止改动** |
| `ledger/applock.js` | 应用锁 PIN | **禁止改动** |
| `ledger/tools/*.cjs` | 三套测试 | **禁止改动** |

---

## 2. 当前设计 token

```css
:root {
  --bg: #f5f5f7;        --panel: #ffffff;
  --text: #1c1c1e;      --sub: #6e6e73;
  --line: #e5e5ea;      --accent: #5b5bd6;
  --accent-soft: #eeecff; --danger: #d70015;
  --shadow: 0 8px 30px rgba(0,0,0,.08);
  --radius: 18px;
}
[data-theme="dark"] {
  --bg: #111114;        --panel: #1c1c20;
  --text: #f2f2f7;      --sub: #98989f;
  --line: #333338;      --accent: #8e8eff;
  --accent-soft: #2b2b45; --danger: #ff453a;
  --shadow: 0 8px 30px rgba(0,0,0,.45);
}
```

| 项 | 现状 |
|---|---|
| 字体 | `-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei"` 15px/1.5 |
| 圆角 | 卡片 22px、面板 14–18px、按钮 11–12px、胶囊 999px |
| 容器 | `.app` max-width 860px，左右 padding 16px |
| 断点 | 仅一个：`@media (min-width: 700px)`（面板从底部弹起改为居中） |
| 图标 | 内联 SVG，统一 20×20，stroke 1.9，圆头圆角 |
| 身份卡 | `flex: 0 0 min(340px, 92%)`，`aspect-ratio: 1.586/1`，横向 `scroll-snap` |
| 身份类型色 | 邮箱 `#5b5bd6` / 手机 `#14b8a6` / 社交 `#ec4899` |
| 卡片渐变 | 邮箱 `#4f46e5→#7c6cf0`、手机 `#0f766e→#14b8a6`、社交 `#be185d→#f472b6` |

---

## 3. 现状截图（视觉基线）

| 文件 | 内容 |
|---|---|
| `shot-picker.png` | 点选添加面板，网站图案网格 |
| `shot-desktop-phone.png` / `shot-desktop-email.png` | 桌面 1440×900 卡包（手机号 SIM 卡 / 邮箱卡） |
| `shot-mobile-sim.png` | 手机 390×844 SIM 卡，露出下一张一角 |
| `shot-mobile-flip.png` | 左右翻看中间态 |
| `shot-mobile-theme.png` | 主题圆形扩散动画中间帧 |
| `shot-map-desktop.png` | 关系图全貌（明文） |
| `shot-map-focus.png` | 关系图聚焦态 |
| `shot-map-mobile.png` | 手机端关系图（隐私打码态） |

深色主题截图未单独留档，改完请自行补。

---

## 4. 待解决的视觉问题

1. **关系图连线太淡**：`app.js:212` 常态 `stroke-opacity .4` / `stroke-width 1.7`，多条线交叉时糊成一团，手机上几乎看不清；聚焦时亮线也不突出。建议常态 55% / 2px，聚焦亮线 90% / 2.6px，暗线保持 6% / 1px。
2. **关系图身份打码后无法辨识**：隐私模式下三个身份都是等长 `••••`，只有圆点颜色区分类型，看连线时不知道是哪个号。建议有备注名（`label`）时优先显示备注，无备注才打码。
3. **网站图案辨识度**：目前是「品牌色方块 + 首字」，不是官方 logo。若要换成真实图标，必须满足：本地打包（不请求第三方）、可离线、有回退（无图标时仍显示首字）。不允许改为在线 favicon。
4. **浅色主题对比**：`.map-node.dim { opacity: .3 }` 在浅色下偏弱、深色下偏强，可考虑按主题分别给值。

---

## 5. 硬约束（违反会直接坏）

1. **零依赖**：不引入框架、CSS 库、图标库、网络字体、构建工具。所有资源同源。
2. **CSP**：`script-src 'self'` —— 不能加内联 `<script>`、不能引 CDN。内联 `style` 属性可用（`style-src` 含 `'unsafe-inline'`）。
3. **暗色必须配全**：新增任何颜色都要在 `[data-theme="dark"]` 给出对应值，否则深色下会瞎。
4. **主题色两处硬编码**：`app.js` 里 `applyTheme` 改 `meta[name=theme-color]` 时写死 `#111114` / `#f5f5f7`，改 `--bg` 要同步改这两处；`manifest.webmanifest` 的 `theme_color` / `background_color` 也要对齐。
5. **改 shell 文件必须 bump 缓存**：动 `index.html` / `styles.css` / `app.js` / 任一 js 后，把 `sw.js` 的 `CACHE = 'ledger-v5'` 改成 v6、v7……否则用户永远看到旧样式。
6. **DOM 契约**：`app.js` 依赖这些选择器与属性，不能改名或删：`#btnTheme` `#btnMask` `#btnMenu` `#fab` `#wallet` `#dots` `#map` `#mapLines` `#sheetRoot` `#toast` `#lockRoot` `#fileInput`，`.tab` `.view` `.wcard` `.map-node` `.node-dot` `.site-icon` `.pick`，以及 `data-kind` `data-focus` `data-id` `data-pick` `data-idp` `data-action` `data-handle` `data-cat`。
7. **关系图连线**：颜色/粗细写在 `app.js:212` 的模板字符串里（`stroke="var(--accent)" stroke-opacity="..." stroke-width="..."`），改样式要同步改那一行，只改 CSS 不生效。
8. **卡片尺寸**：宽度依赖 `min(340px, 92%)` + `aspect-ratio`，改完必须同时验 390px 和 1440px 两个视口，且保证窄屏右侧露出下一张（约 16px 翻看提示）。
9. **不碰逻辑**：加密、同步、合并、应用锁、数据格式一律不动；不改 localStorage 的 key 与数据结构。

---

## 6. 验收

改完后跑：

```bash
cd ledger
node --check app.js && node --check sw.js
node tools/test-crypto.cjs && node tools/test-sync.cjs && node tools/test-transport.cjs
```

预期：三个脚本分别输出 `all checks passed` / `all checks passed` / `transport tests passed`。

截图需覆盖（浅色 + 深色各一遍）：卡包（手机 + 桌面）、网站列表、关系图（全貌 + 聚焦）、添加面板、同步面板、锁屏。

我会检查：控制台无报错、无 CSP 违规、390/1440 两档布局不破、暗色下所有文字可读、SW 版本已 bump。

---

## 7. 明确不做

- 不改信息架构、不加新功能、不调整交互流程（翻看、聚焦、弹层逻辑保持原样）。
- 不为视觉效果牺牲离线能力或引入任何网络请求。
- 不重构 `app.js` 的渲染结构；改样式优先动 CSS，必须动 JS 时只改颜色/尺寸字面量。
