# 账号簿 Ledger · Android 打包工程

把 `../ledger/` 的单页应用打成**自包含 APK**（Capacitor 7）。前端资源全部进包，用本地
`https://localhost` 加载，不访问线上域名，也不受分享 cookie 30 天过期的影响。

## 产物

| 文件 | 说明 |
|---|---|
| `dist/ledger-1.5-20261204.apk` | 最新 release 包，4.5 MB（清空操作二次验证、回收站加密、FLAG_SECURE） |
| `dist/ledger-1.1-20261203.apk` | 1.1 的 release 包，4.5 MB（四套风格 + 应用锁加密账本） |
| `dist/ledger-1.0.apk` | 1.0 的 release 包，3.0 MB |
| `android/app/build/outputs/apk/release/app-release.apk` | 构建原始输出 |

包名 `com.ledger.accounts`，版本 1.5 (versionCode 6)，minSdk 23（Android 6.0），targetSdk 35。

`MainActivity` 里设了 `FLAG_SECURE`：系统最近任务的缩略图和截屏都拿不到界面内容。
调试时 `adb exec-out screencap` 只会得到一张全黑图，这是预期行为——要看界面内容只能走
CDP 读 DOM。

## 重新构建

```bash
cd apk
python build-www.py                 # 从 ../ledger 装配 www/，打 WebView 补丁，去掉 manifest 里的 screenshots
node make-android-icons.cjs         # 生成启动图标与启动图（改了 icon.svg 才需要）
npx cap copy android                # 必须：把 www/ 同步进 android/app/src/main/assets/public
cd android && ./gradlew.bat assembleRelease
```

漏掉 `cap copy` 的后果是 `packageRelease` 报 `UP-TO-DATE`，打出来的还是上一次的旧包——
构建显示成功，但改动没进去。

装了新插件之后要改跑 `npx cap sync android`：它会写 `android/capacitor.settings.gradle`、
`android/app/capacitor.build.gradle` 和 `assets/capacitor.plugins.json`，把插件真正编进包，
只做 `cap copy` 是不够的。

环境变量（本机路径，见 `toolchain/`）：

```bash
JAVA_HOME=D:/wbd输出存储/2026-12-02-17-31-57/apk/toolchain/jdk21
ANDROID_HOME=D:/wbd输出存储/2026-12-02-17-31-57/apk/toolchain/android-sdk
GRADLE_USER_HOME=D:/wbd输出存储/2026-12-02-17-31-57/apk/.gradle
```

## 签名

`keystore/ledger.jks`，别名 `ledger`，密码在 `android/keystore.properties`。
**这两样丢了就无法覆盖升级已安装的旧版本**（Android 只认同一个签名证书的更新），
备份好再分发。证书 SHA-256：`6214e0e0ffdaff2d04dc79d293a0e4cec651cacbeba493a7d2ebcf444df9e988`。

## 五个必须知道的改动

1. **`android:allowBackup="false"`。** Capacitor 模板默认是 `true`，那会把应用私有目录
   （含 `app_webview/` 里的 localStorage，**明文**）送进系统备份链路——开了云备份就上传厂商云，
   插电脑还能 `adb backup` 导出。「数据只存在这台设备」这个承诺会因此被绕开。
   你自己的加密备份走应用内导出，不依赖系统备份，所以这条没有使用代价。
   验证方式：`adb shell dumpsys package com.ledger.accounts | grep flags=`，`flags` 里
   应当**没有** `ALLOW_BACKUP`。
2. **Service Worker 在 WebView 里被禁用。** 资源是本地文件，SW 没有意义；Capacitor 用
   `https://localhost` 提供页面，只判 `location.protocol` 会照样注册，所以 `build-www.py`
   额外加了 `location.hostname !== 'localhost'` 和 `!window.Capacitor` 两个条件。
   它用精确字符串替换，锚点对不上会直接报错退出，避免静默打出坏包。
3. **manifest 里的 `screenshots` 在包内被删掉。** 截图只用于浏览器安装横幅，APK 里不装，
   `KEEP` 不拷它们，引用留着就是一组死链。`build-www.py` 用正则移除该字段，删完还会
   `json.loads` 复验；`../ledger/manifest.webmanifest` 是线上 PWA 用的，那里照旧保留截图。
4. **Android 返回键按层级回退，不会一按就退出。** 顺序：锁屏（最小化，禁止绕过）→ 弹层 →
   菜单 → 关系图聚焦 → 回首页 → `exitApp()`。只在原生平台注册（`isNativePlatform()`），
   浏览器里 `Plugins.App` 是 AppWeb 空实现，挂上去只会换来一堆 unimplemented。
   **这条依赖 `capacitor.js` + `capacitor-app.js` 两个 JS 一起进包**，见下面坑表的最后一行。
   注册了 `backButton` 监听就必须自己调 `exitApp()`，否则按返回键毫无反应（Capacitor
   把默认退出权交给了 JS）。
5. **`www/` 是生成物，不要直接改。** 改 `../ledger/` 里的源码，重新跑 `build-www.py`。

## 踩过的坑（复现时按这个顺序排查）

| 现象 | 原因 | 处理 |
|---|---|---|
| wrapper 下载超时 / 502 | Java 不读 `http_proxy`，代理又对 `services.gradle.org` 返回 502 | 发行包从 `mirrors.cloud.tencent.com/gradle/` 预下到 `.gradle/wrapper/dists/`，构建走直连 |
| `Your project path contains non-ASCII characters` | 工程在含中文的目录下，AGP 默认拒绝 | `gradle.properties` 里 `android.overridePathCheck=true`；构建能过，但 `aapt2` 会报一条 `android.jar` stat 失败的告警，非致命 |
| `无效的源发行版：21` | Capacitor 7 要求 JDK 21，装的是 17 | 换 `toolchain/jdk21` |
| 自适应图标一片空白 | 模板的 `ic_launcher_background` 是 `#FFFFFF`，白图案配白底 | `make-android-icons.cjs` 改成取 `BG_MID`（当前金属灰 `#5A626C`） |
| **装了插件，按返回键毫无反应** | 只装了 Java 侧插件。`capacitor.plugins.json` 只让原生去加载 `AppPlugin` 这个类，而 `window.Capacitor.Plugins.App` 要等 `registerPlugin('App')` 执行后才存在——那个函数在 `@capacitor/core` 的 JS 里，本项目没有打包器就不会自动加载。于是 `if (App)` 恒假，监听从未注册；但 AppPlugin 的 `OnBackPressedCallback` 已经把返回键吃掉了，`hasListeners` 为假且 `canGoBack()` 为假时它的分支什么都不做 | `build-www.py` 把 `@capacitor/core/dist/capacitor.js` 和 `@capacitor/app/dist/plugin.js` 一并打进包，并在 `app.js` 之前按 core → 插件 → app 的顺序引入 |

## 验证脚本

没有真机也没有模拟器（`toolchain/` 里没装 system-image），所以全部验证在桌面 Chromium 里
对着**从 APK 解出来的那份资源**跑，不是拿源码目录凑数。

| 脚本 | 作用 |
|---|---|
| `unpack-check.py` | 从 APK 解出 `assets/public` 到 `apk-inspect/`，校验字节数、PNG 头、manifest 引用、SW 短路 |
| `serve-inspect.py` | 以 `no-store` 服务 `apk-inspect/`（默认 8772），等价于 Capacitor 的 `https://localhost` |
| `open-check.py` | 390/1280 两个视口打开，断言全资源 200、首屏 0 错误、CSS 生效、无横向溢出 |
| `seeded-shot.py` | 灌 3 邮箱 5 网站，验证卡片与关系图渲染、横滑不错位 |
| `back-button-test.py` | 注入 mock 的 `Capacitor.Plugins.App`，逐层验证返回键的 7 个分支 |
| `cap-boot-check.py` | 验证 capacitor.js 跑起来了、`registerPlugin` 可用、`Plugins.App` 存在 |
| `lock-ui-check.py` | 应用锁：前 3 次错误不罚、第 4 次起提示等待秒数、等待期内正确 PIN 也进不去、刷新绕不过、等待结束能解锁 |

跑测试要启动调试浏览器：`python <skills>/browser-automation-cdp/scripts/start_chrome.py --temp`。
注意浏览器进程会随启动它的 shell 一起退出，**启动和测试要放在同一条命令里**。

## 安装到真机：只走这一条

```bash
adb install -r ledger-1.0.apk
```

输出 `Performing Streamed Install` 才对——分块流式安装，替换现有包并保留数据。

**不要用 `pm install -r <路径>`。** 2026-12-03 实测：同一个包用 `adb install -r` 装过两次，数据都在；
换成 `adb shell pm install -r /data/local/tmp/ledger-1.0.apk`，返回 `Success`，但库数据、PIN、
同步配置全没了（`firstInstallTime` 不变，`am force-stop` 重启后仍是 0 条身份）。

注意 `removePackageDataLI` 这行日志**在两条路径下都会打印**，它只表示旧 code path 被摘掉，
不代表数据被删。真正的判据是 `Retain data and using new`：

```bash
adb logcat -d -b system | grep -E "Retain data|removePackageDataLI"
```

装完核对（`firstInstallTime` 应当与装之前一致）：

```bash
adb shell dumpsys package com.ledger.accounts | grep -E "firstInstallTime|lastUpdateTime"
```

但最终判据只有一个：**应用内身份/网站条数还在不在**。任何日志都比不过这一条。

## 真机验证

### 三星 Galaxy S25 Ultra / Android 17（API 37）/ 1080×2340 / dpr 2.8125

这是目前最严的一台：`targetSdk 35` 在 API 37 上 `windowOptOutEdgeToEdgeEnforcement` 已经失效，
系统强制 edge-to-edge（`mAppBounds=Rect(0,0-1080,2340)`，不再扣除状态栏/导航栏），
所以只能靠 CSS 的 `env(safe-area-inset-*)` 撑开。

实测（`apk/s25-ui-test.py`、`s25-export-test.py`、`s25-import-e2e.py`、`s25-lock-import-test.py`）：

| 项 | 做法 | 结果 |
|---|---|---|
| safe-area 真实值 | 注入探针读 `env(safe-area-inset-*)` | `top=35px / bottom=15px`，非零，说明 WebView 正确上报了 |
| 状态栏不压内容 | 读 `.topbar` 的 padding 与 rect | `padTop=53px ≥ 35px`，标题底边 103px，未侵入状态栏 |
| 手势条不压内容 | 读 `.fab` 底边与 `innerHeight - bottom` | `793 ≤ 817`，无遮挡；全树扫描无溢出元素 |
| 主题切换 | 点 `#btnTheme` | `light → dark`，body 背景切成 `rgb(17,17,20)`，可切回 |
| 输入框可见 | 打开添加弹层并聚焦 `#fValue` | 底边 559 < 视口 832，未被挡 |
| 导出加密备份 | 应用内导出 → `adb shell ls /sdcard/Download/` | 落盘 447 B，属主 `u0_a306`；拉回本地用 Node WebCrypto 解密成功，身份与原文一致 |
| 导入备份 | 注入 File 走页面自身导入流程 | toast「已导入：1 个身份，0 个网站」，身份数回到 1 |
| PIN 位数 | 两框都填 5 位 | 被拒，toast「PIN 需要 6 到 8 位数字」 |
| PIN 正常开启 | 两框填 6 位 | `ledger.lock` 写入成功 |
| 回收站加密 | 开锁后读 `ledger.trash` | 是 `{ledgerEncrypted:1, app, kdf, iter, salt, iv, ct}` 信封，非明文 |
| 清库二次验证 | 点「清空全部数据」 | 先出「确认操作」弹层；取消后身份数原样为 1 |
| 正式包无调试口 | `/proc/net/unix \| grep devtools` | 本应用进程 0 个（另两个 socket 属 Google 短信的 stetho） |

### 一加 8T / Android 11 / 1080×2400

用 `adb` 装到真机后逐项实测，以下全部通过：

| 项 | 做法 | 结果 |
|---|---|---|
| 安装 | `adb install -r` | Success，无签名冲突 |
| 首屏渲染 | 冷启动截图 | 导航、分类、空状态、FAB 齐全，无白屏 |
| 返回键·退出 | 首页按 `keyevent 4` | 应用退出，露出下层窗口 |
| 返回键·回退 tab | 切关系图后按返回 | 回到卡包，**应用未退出** |
| 返回键·关弹层 | 打开新增表单后按返回 | 弹层关闭，停在列表 |
| 数据持久化 | 新增邮箱 → `am force-stop` → 重启 | 卡片和统计仍在 |
| 加密解密 | 点眼睛图标 | 明文正确显示 |
| 剪贴板 | 点复制 → 表单长按粘贴 | 拿到 `test.user@example.com` |
| 系统备份已关闭 | `dumpsys package com.ledger.accounts \| grep flags=` | `flags` 无 `ALLOW_BACKUP`（改 `allowBackup="false"` 之前是有的） |
| 导出备份 | 应用内导出 → `adb shell ls /sdcard/Download/` | 文件真的落盘，拉回本地能解密还原（含中文与 emoji） |
| 导入备份 | 系统文件选择器选回刚才那份 | 身份/站点条数一致，备注原样 |

### 导出在 WebView 里原本是坏的

这不是猜的，是 2026-12-05 真机实测出来的：`<a download href="blob:...">` 在安卓 WebView 里
会走 `WebViewClient.onDownloadStart`，而 Capacitor 没有实现它——没设 `DownloadListener`
等于把请求直接丢掉。**界面上 toast 照样弹「备份已下载」，文件却根本不存在。**

导入倒是好的（`<input type="file">` 走 `onShowFileChooser`，Capacitor 有实现），
所以这个组合最坑：数据存得进去、拿不出来，而备份是唯一的灾备手段。

修法是在 `MainActivity` 里加 `@JavascriptInterface` 的 `LedgerDownload.save(name, base64)`：
Android 10+ 走 MediaStore 写公共 Download 目录（不需要任何存储权限），9 及以下退到
`getExternalFilesDir(DOWNLOADS)`。JS 侧 `download()` 优先走它，并且**必须据实报落点**——
同名文件已存在时 MediaStore 会改名成 `xxx (1).json`，提示里要报回查出来的真名。

至此「物理返回键 → `OnBackPressedCallback` → JS 事件」这一跳已在真机确认打通。

### 真机才暴露的四个缺陷（已修）

1. **导出永远「成功」但文件不存在。** 见上一节。
2. **状态栏是 Capacitor 模板的靛蓝 `#3F51B5`。** `styles.xml` 的 `AppTheme` 引的是库里的
   `colorPrimary`，跟这套浅灰界面完全不搭。现在由 JS 在每次切皮肤/主题时算底色相对亮度，
   通过 `LedgerUI.setStatusBar(color, lightBg)` 传给原生；原生不维护颜色表，加皮肤不用改 Java。
   注意 `SYSTEM_UI_FLAG_LIGHT_STATUS_BAR` 的语义是「**背景浅、请把图标画深**」——参数传反了
   会变成深底深图标，等于看不见。
3. **软键盘把最后一个输入框顶出视口。** 键盘弹起后视口从 801 缩到 468，备注框底边落在
   469，正好压在线外。WebView 不会自己把聚焦元素滚进安全区。修法是 `.sheet-body` 加
   `scroll-padding-bottom` + 输入框 `scroll-margin-bottom: 72px`，并在 `focusin` 后延迟
   280ms（等键盘动画走完再算视口）调 `scrollIntoView({block:'nearest'})`；同时显式声明
   `android:windowSoftInputMode="adjustResize"`，免得某些 OEM 回落到 adjustPan。
4. **复制永远失败。** `navigator.clipboard.writeText()` 在 Android WebView 里被拒绝，
   虽然 Capacitor 的 `BridgeWebChromeClient.onPermissionRequest` 对非摄像头/麦克风请求
   走的是 `request.grant(...)`，实际仍会 reject。改成标准 API 优先、失败降级
   `document.execCommand('copy')`（隐藏 textarea + select），`app.js` 里是 `copyText()`。
   修完真机实测能复制、能粘贴。
5. **触摸点击后按钮残留橙色焦点环。** 那是 WebView 默认 focus outline 用了系统强调色，
   桌面 Chrome 只在 `:focus-visible` 时画，WebView 触摸也会画。CSS 改成
   `button:focus{outline:none}` + `button:focus-visible{outline:2px solid var(--accent)}`，
   键盘导航的可访问性保留。

## 未验证项

- ~~安全区适配在刘海/手势条机型上的差异~~：已在三星 S25 Ultra（Android 17，挖孔 + 手势条）验证，
  `env(safe-area-inset-top)=35px`、`bottom=15px` 都正常上报且布局正确。
- ~~Android 15（API 35）的强制 edge-to-edge~~：在 API 37 上 `windowOptOutEdgeToEdgeEnforcement`
  已被系统忽略（`mAppBounds` 不再扣除装饰区），实测靠 CSS `env()` 就撑住了，无需 WindowInsets 改造。
  但若后续把 `targetSdk` 提到 36+，仍需在 Android 14 及以下回测一遍。
- `http://` 的 WebDAV 服务器会被 Android 的明文流量限制挡住（`https://` 不受影响）。
