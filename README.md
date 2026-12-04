# xbaiy

账号簿 —— 记清每个邮箱 / 手机号 / 社交账号注册了哪些网站和 App。

仓库里放的是同一份应用的两种形态：`ledger/` 是网页版（单页 PWA），`apk/` 是把它装进
Capacitor 壳打成的安卓包。前端代码只有一份，APK 构建时从 `ledger/` 装配过去，不另存副本。

## 目录

| 路径 | 内容 |
|---|---|
| `ledger/` | 单页 PWA 本体：原生 HTML/CSS/JS，**零依赖、无构建、无 npm** |
| `apk/` | Capacitor 7 打包工程与构建链，产物在 `apk/dist/` |
| `ledger/README.md` | 功能、数据结构、加密方案、测试入口的完整说明 |
| `apk/README.md` | 打包流程、签名、真机调试的具体做法 |

## 跑网页版

```bash
cd ledger
python -m http.server 8765 --bind 127.0.0.1
# 打开 http://127.0.0.1:8765/index.html
```

需要 http 而非 `file://`：否则 Service Worker 不注册，本地存储也会按 file 源隔离。

## 打安卓包

```bash
cd apk
python build-www.py                 # 从 ../ledger 装配 www/ 并施加 WebView 补丁
npx cap copy android                # 必须，漏掉会打出旧包
export JAVA_HOME="$PWD/toolchain/jdk21"
export ANDROID_HOME="$PWD/toolchain/android-sdk"
export GRADLE_USER_HOME="$PWD/.gradle"
cd android && ./gradlew assembleRelease --offline
```

三个环境变量都要手设：默认的 `~/.gradle` 里没有 AGP 缓存，`--offline` 会直接报找不到
`com.android.tools.build:gradle`。包名 `com.ledger.accounts`。

## 测试

```bash
cd ledger
bash tools/test-all.sh                       # 九套单测（Node，无需浏览器）
python tools/search-trash-check.py           # 端到端：搜索/排序/回收站/危险操作的二次验证
python tools/sites-ui-check.py               # 端到端：站点目录、分类栏、选择器
```

端到端脚本需要本地服务在 `:8772`、调试浏览器在 CDP `9222`。真机验证见
`ledger/README.md` 的「真机测试」一节。

## 安全设计要点

数据默认只存在这台设备的 `localStorage` 里，不上传任何服务器。

| 项 | 做法 |
|---|---|
| 账本加密 | 开了应用锁后，整个 state 用 PIN 经 PBKDF2（310000 轮）派生的 AES-256-GCM 密钥加密存放 |
| 回收站 | 与主账本同一把密钥加密，解锁前不读进内存，锁定时清空 |
| 密钥生命周期 | 只在内存派生，不落任何持久化存储；锁屏、切后台、点「立即锁定」立即丢弃 |
| 应用锁 | PIN 走 PBKDF2（120000 轮）加盐哈希，只用于校验；6-8 位；失败 3 次后 5s 起翻倍延迟，上限 5 分钟，计数落盘重启绕不过 |
| 备份文件 | 独立密码经 PBKDF2（310000 轮）派生密钥，12 字节随机 IV + 16 字节 tag |
| 同步 | GitHub Gist / WebDAV，只传密文；令牌与密钥只在内存，走 header 不进 URL；WebDAV 强制 https |
| 截屏防护 | 安卓壳设 `FLAG_SECURE`，系统最近任务的缩略图与截屏都拿不到明文 |
| 危险操作 | 「清空回收站」「清空全部数据」需二次验证：开了应用锁验 PIN，未开锁须手打确认词 |

**这个工具不存完整密码。** 备注字段的示例就写明了用法：只记前几位和后几位，中间用省略号
代替（`Ab…yz`），看到能想起来就够了；完整密码交给系统密码管理器。

## 许可

个人项目，未附许可协议。
