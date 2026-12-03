# 账号簿 · Ledger

记清每个邮箱 / 手机号 / 社交账号注册了哪些网站和 App。单页 PWA，原生 HTML/CSS/JS，**零依赖、无构建、无 npm**。

## 跑起来

```bash
python -m http.server 8765 --bind 127.0.0.1   # 在 ledger/ 目录下执行
# 打开 http://127.0.0.1:8765/index.html
```

需要 http 而非 `file://`，否则 Service Worker 不注册、本地存储按 file 源隔离。

## 数据与加密

| 项 | 实现 |
|---|---|
| 本地存储 | `localStorage['ledger.v1']`，单键存整个 state；主题 `ledger.theme`、打码开关 `ledger.mask` |
| 备份加密 | PBKDF2-HMAC-SHA256（310000 轮）派生 AES-256-GCM，12 字节随机 IV + 16 字节 tag |
| 密钥生命周期 | 只在内存派生，**不写 localStorage**；导出/导入会话结束即丢弃 |
| 应用锁 | PIN 走 PBKDF2（120000 轮）加盐哈希存盘；失败 3 次后从 5s 起翻倍延迟，上限 5 分钟；计数与等待期也在本地，重启应用绕不过 |
| 备份 / 同步密码 | 下限 8 位（4 位数字在 GPU 上对 310000 轮 PBKDF2 是分钟级，备份文件一旦外流等于没加密） |
| 同步凭据 | GitHub token / WebDAV 账号密码只在内存，请求走 header（Bearer / Basic），**不进 URL** |

加密原语在 `backup-crypto.js`（UMD，可被 Node 直接 require），同步协议在 `sync.js`，锁在 `applock.js`。

## 同步

- **GitHub 私密 Gist**：Bearer 头鉴权；Gist 不支持 `If-Match`，并发保护有限。
- **WebDAV**：Basic 头鉴权 + `If-Match` 条件写，避免覆盖别人的新版本。跨域服务器必须回 `Access-Control-Expose-Headers: ETag`，否则浏览器读不到 ETag、条件写会退化成盲写——这条已写在同步面板提示里。
- 合并用逻辑时钟（`clock` / `touch()`）而非 `Date.now()`：墓碑不清理、平局确定性收敛、失效链接回滚。
- **多设备必须采信云端信封里的 `salt`。** 每台设备「开启同步」都会新生成一个 salt，而密钥是
  `PBKDF2(密码 + salt)`；如果各用各的，第二台设备就永远解不开云端数据（信封里明明带着 salt）。
  所以 `开启同步` 的顺序是：探测 → 拉取 → 用 `saltOf()` 取云端 salt 覆盖本地 → 派生密钥 → 合并 → 回写。
  另外 `initGist()` 返回的 id 必须接回来存进 conf，否则本机 push 会打到 `/gists/undefined`。

## 测试

```bash
bash tools/test-all.sh              # 六套本地：crypto / sync / transport / lock / crossdevice / gist-cleanup
bash tools/test-all.sh --online     # 再加 gist-config（真调 GitHub API，需 GH_TOKEN 与 SYNC_PASS）
```

单跑：

```bash
node --check app.js && node --check sync.js   # 语法
node tools/test-crypto.cjs                    # 加解密往返、错密码、独立 PBKDF2 交叉验证
node tools/test-sync.cjs                      # 时钟覆盖、平局、墓碑、链接清理
node tools/test-transport.cjs                 # mock fetch：Gist/WebDAV 鉴权、ETag/412/404
node tools/test-lock.cjs                      # PIN 失败递增延迟、等待期不可绕过、重启后仍生效
node tools/test-crossdevice.cjs               # 假 Gist：第二台设备采信云端 salt 后才能解开并合并
python tools/test-gist-cleanup.py             # 假接口：备份/还原分支，含「原本没库时删掉新建的 gist」
python tools/gist-config.py                   # 真 Gist 端到端；自带备份，跑完把真实库写回原样
```

### 提交前自动跑

`core.hooksPath` 指向 `tools/git-hooks`，提交到代码时自动跑六套，失败即中止。
**新克隆的仓库要先执行一次**，否则钩子静默不生效：

```bash
git config core.hooksPath ledger/tools/git-hooks
```

只在改到 `ledger/*.js|css|html` 或 `apk/*.py|js|gradle|xml` 时触发，纯文档和截图的提交直接放行。
`--online` 那套不进钩子（要令牌、40 秒），需要时手动跑。

断网实测（需先起上面的 http.server，再启动调试浏览器）：

```bash
python tools/offline-check.py                 # 断言 SW 已接管、14 个 shell 资源已缓存、离线可完整渲染
```

## 图标

```bash
node tools/make-icons.cjs
```

按 `icon.svg` 的几何用 SDF 光栅化（4×4 超采样），零依赖直出 PNG：

| 文件 | 用途 |
|---|---|
| `icon-192.png` | manifest 普通图标，圆角外透明 |
| `icon-256.png` | Windows 桌面快捷方式 / 任务栏按 256 取图 |
| `icon-512.png` | 安装横幅与高 DPI，圆角外透明 |
| `icon-maskable-512.png` | maskable，满幅背景 + 图案收进 78% 安全区 |
| `apple-touch-icon.png` | iOS 180px，满幅方形（圆角由系统裁） |

改配色或造型时**先改 `icon.svg`，再同步 `make-icons.cjs` 里的常数**并重新生成，两边不要各改一份。

安装对话框的预览图（`manifest.screenshots`）另生成：

```bash
python -m http.server 8768 --bind 127.0.0.1   # 另开一个终端，仍在 ledger/ 下
python tools/make-screenshots.py              # 需调试浏览器（CDP 9222）
```

它先抓真实界面（按 `.app` 包围盒裁切，存 `tools/raw-*.png`），再排进 `tools/install-banner.html` 的构图，输出 `screenshot-wide.png` 1280×720 与 `screenshot-narrow.png` 720×1280。**manifest 里声明的 sizes 必须和成品实际像素一致**，否则 Chrome 会忽略那张图。

## 约束（改代码前先看）

1. `index.html` 有 CSP meta：`script-src 'self'`。新增脚本必须走外链，内联事件一律不可用。
2. `style-src` 含 `'unsafe-inline'`，因为关系图连线要在 JS 里拼 `stroke` 等样式。
3. **改任何 shell 资源都要 bump `sw.js` 的 `CACHE`**（当前 `ledger-v17`），否则已有客户端会一直跑旧代码。
4. 关系图的连线样式写在 `app.js` 模板字符串里，不在 CSS 里；身份配色是 `styles.css` 的 `--id-1..8`，深浅两套都要配。
5. 令牌、派生密钥不得写入 localStorage / sessionStorage / URL。

## 目录

```
index.html   结构 + CSP
styles.css   全部视觉（设计 token 在 :root 与 [data-theme=dark]）
app.js       数据层、CRUD、卡包、关系图、打码、导入导出、同步面板
backup-crypto.js / sync.js / applock.js
sw.js        cache-first shell
manifest.webmanifest
guide.html   分享链接的访问说明（cookie 机制、curl 写法）
tools/       图标生成、横幅构图、测试、断网实测、测试数据
```
