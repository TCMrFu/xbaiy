# Account Atlas 整改清单

> 结论：加密原语没问题，问题集中在密钥落盘、令牌传输、合并时序和分发信任。按 P0 → P2 顺序做，每条都带验收标准。
> 证据来自 2026-12-02 的 `main` 分支（commit `a08d5fe`，v2.6）。

## 总览

| # | 问题 | 严重度 | 优先级 | 验收方式 |
|---|------|--------|--------|----------|
| 1 | 解密密钥与令牌明文落盘 | 高 | P0 | 存储里查不到可直接用于解密的 key |
| 2 | Gitee 令牌走 URL query | 高 | P0 | 抓包 URL 无 `access_token` |
| 3 | 网页无 CSP | 中高 | P1 | 响应头有 CSP，功能不回归 |
| 4 | 合并靠客户端时钟、墓碑过期、无条件写 | 中 | P1 | 三个单测覆盖时钟/墓碑/并发 |
| 5 | iOS IPA 自签与分发 | 中 | P2 | Release 有校验和，README 有提示 |
| 6 | 项目新、bug 与文档滞后 | 中 | P2 | issue #14 关闭，README 补齐 |

---

## P0-1 解密密钥与令牌明文落盘

**证据**
- `app.js:2241`：`conf = { provider, token, salt, key: b64(await crypto.subtle.exportKey('raw', key)), gistId, at }` → `localStorage.setItem('atlas.sync', ...)`
- `app.js:2118`：冷启动直接读 conf，`app.js:2218` 直接 `importKey('raw', unb64(conf.key))`，解密不需要密码
- `android/.../Sync.kt:38-47`：`SyncConf(token, salt, key, ...)` → `SharedPreferences`（`Sync.kt:82`）
- `native/Sync.swift:11-20`：同结构 → `UserDefaults`（`Sync.swift:66`）
- 同步密码只在首次派生（`app.js:2238-2239`）和换设备校验（`app.js:2235`）时使用

**风险**：拿到浏览器 profile / 设备备份就拿到全部明文数据。网页版还没有应用锁，共用电脑直接可见。

**整改（分端，最小改动）**
- Web：`atlas.sync` 里删掉 `key`，只留 `salt`/`token`/`gistId`。启动时要求输入同步密码 → `derive()` → 内存 key。不提供"记住密码"选项；要记住就靠浏览器自身的密码管理。
- Android：`key` 移到 Android Keystore（不可导出的包裹 key 加密后落盘），`token` 可继续留 SharedPreferences。解锁路径复用现有 `AppLock`。
- iOS：`key` 移到 Keychain，`kSecAttrAccessibleWhenUnlockedThisDeviceOnly`，解锁复用现有 `AppLock`。
- 内存中的 key 在锁屏时置空，解锁时重新取。
- 不要顺手重构同步模块，只改 conf 的存储和取用路径。

**验收**
- `localStorage` / SharedPreferences / UserDefaults 中不存在能直接用于 AES-GCM 解密的 32 字节 key（用 grep / `adb backup` / plist 导出核对）
- 单测：模拟冷启动直接触发 sync，未输入密码时应失败
- 换设备流程不变：新设备用 token + 同步密码仍能解开历史 gist
- 锁屏后 key 从内存清除，解锁后恢复

---

## P0-2 Gitee 令牌走 URL query

**证据**：`app.js:2144-2146`
```
if (prov === 'gitee') {
  if (init.method === 'GET') url += '?access_token=' + encodeURIComponent(token);
```
GitHub 分支（`app.js:2148`）用的是 `Authorization: Bearer`，反而更干净。

**风险**：长期令牌出现在服务器访问日志、代理日志、监控系统和浏览器扩展可见的请求 URL 里。

**整改**
1. 先实测 Gitee API v5 是否接受 `Authorization: token <token>` 或 `Bearer <token>` 请求头。官方文档只明示 query 参数，社区有 header 用法，不能靠猜。
2. 支持 → Gitee 与 GitHub 统一走 header，删掉 query 拼接。
3. 不支持 → 保留 query，但在 UI 明确提示"令牌随请求发送，务必用专用令牌并定期轮换"；不要为此自建服务器代理（破坏零服务器定位）。
4. 两端都要求令牌权限最小化：只勾 gists，设过期时间。

**验收**
- 抓包确认 GET `/gists` 的请求 URL 中无 `access_token`
- 用最小权限令牌跑通开启 / 同步 / 关闭全流程
- 撤销旧令牌后同步失败并给出明确错误提示

---

## P1-3 网页无 CSP

**证据**：`curl -I https://huichen.dev/account-atlas/` 无 `Content-Security-Policy`；`index.html:13` 有内联主题脚本，页面大量 inline style。

**风险**：XSS 或恶意浏览器扩展可直接读走 localStorage 里的 key / token（在 P0-1 改完后 key 已不在 localStorage，但 token 和明文数据仍在）。

**整改**
- 在托管层加响应头。GitHub Pages 不能自定义 header，需迁到可配置的托管（Cloudflare Pages / Netlify / 自有 nginx）。
- CSP 初稿（域名按实际请求补齐）：
  ```
  default-src 'self';
  script-src 'self' 'nonce-<每次响应生成>';
  style-src 'self' 'unsafe-inline';
  img-src 'self' data: blob: https:;
  connect-src 'self' https://api.github.com https://gitee.com https://itunes.apple.com;
  object-src 'none';
  base-uri 'none';
  ```
- `index.html:13` 的内联脚本改为外部 `theme.js`（或加 nonce），避免为一段主题代码开 `unsafe-inline` 给 script。
- `sw.js` 的缓存策略不用改；离线 shell 仍然是同源资源。

**验收**
- `curl -I` 能看到 CSP；浏览器控制台无 CSP 违规
- 主题切换、加密同步、App Store 图标搜索、离线 PWA 全部回归正常
- `connect-src` 没有 `*`，`script-src` 没有 `unsafe-eval`

---

## P1-4 合并逻辑：客户端时钟、墓碑过期、无条件写

**证据**
- `app.js:162`：`x.updatedAt = now`（即 `Date.now()`）
- `app.js:2170`：按 `updatedAt` 取大者
- `app.js:2179`：90 天后清除删除墓碑
- `app.js:2205`：Gist PATCH 无条件写
- Android / iOS 的 WebDAV 已有 412 重试（`Sync.kt:293`、`Sync.swift:289`），但 gist 分支没有

**风险**：设备时钟不准 → 旧数据覆盖新数据；删除超过 90 天 → 对端 resurrection；并发写 → 丢更新。

**整改（最小实现）**
- 加逻辑时钟：state 增加 `clock` 字段。每次本地改动 `clock = max(本地 clock, 远端见过的最大 clock) + 1`，用 `clock` 做冲突判定，`updatedAt` 只保留作展示。PC 端三端都要改，格式兼容旧数据（缺失时回退到 `updatedAt`）。
- 墓碑：去掉 90 天自动清除。墓碑数据量极小，留着比丢数据划算。真要清，必须所有已知设备确认后再清。
- 写前校验：Gist PATCH 前重读一次，若内容 hash 与本次读到的不同，重新 merge 再写，最多重试 3 次。GitHub Gists API 文档不支持 `If-Match`/ETag 条件写（已核对），只能这样做。
- 同步状态显示的 `at` 是展示用时间戳，不要参与冲突判定。

**验收**
- 单测：A 设备时钟调快 1 天，B 设备正常，交替改同一条记录，合并后保留实际后操作的内容
- 单测：删除后模拟 91 天再同步，删除状态不复活
- 单测：两设备并发写，最终收敛到同一份且都不丢记录
- 旧版本数据（只有 `updatedAt`）能正常读入并合并

---

## P2-5 iOS IPA 自签与分发

**证据**：README 明确 IPA 未签名，需 SideStore / 爱思助手 / Sideloadly 自签；开发者账号 99$/年导致不上架。

**风险**：免费证书 7 天吊销；从非官方渠道拿到的 IPA 可能被植入代码。

**整改**
- 每个 Release 附 `SHA256SUMS`，并在发布说明里写清对应的 commit。
- README 顶部醒目提示：只从 Releases / huichen.dev 下载；自签证书需定期重签；不要找第三方代签。
- 继续把 PWA 作为默认推荐安装方式（现状已经如此，保持）。
- 不上架 App Store 是成本决定，不列为整改项。

**验收**：用户能从 Release 校验下载包 hash；README 有风险提示；第三方下载链接被明确标注为非官方。

---

## P2-6 项目新、bug 与文档滞后

**证据**
- 仓库 2026-11-18 建立，4 个 open issue；#14 是 v2.5 在 vivo / Android 11 上的 bug 录屏，未处理
- README 没写原生端已支持的 WebDAV 同步（坚果云 / 群晖 / AList）和 2.6 的密码加密备份
- 原生端有 14 个测试类（`BackupCryptoTest`、`InteropTest` 等），网页端只有 `tools/test-backup-crypto.mjs`

**整改**
- 先复现 issue #14（有录屏），修复或标注无法复现并索要更多信息。
- README 补 WebDAV 同步、加密备份、应用锁的说明；功能以代码为准对齐。
- 网页端把 `merge()` 和 `BackupCrypto` 抽成可独立调用的函数，扩展 Node 测试覆盖合并逻辑（P1-4 的验收就挂在这里）。
- 发布说明区分功能变更和安全相关变更。

**验收**：#14 关闭；README 与代码功能一致；`node tools/test-*.mjs` 全部通过。

---

## 实施顺序

1. **P0-1** 密钥落盘 —— 收益最大，改动集中在 conf 存储和解锁路径
2. **P0-2** Gitee 令牌 —— 一行拼接的改动，先实测 header 支持
3. **P1-3** CSP —— 托管配置 + 一个内联脚本外移
4. **P1-4** 合并逻辑 —— 三端同步改，配三个单测，工作量最大
5. **P2-5 / P2-6** 分发与文档 —— 可与上面并行

## 不要做

- 不要自创加密算法或改 KDF 参数，现有 PBKDF2 + AES-GCM 实现是对的
- 不要把 token 和解密 key 放在同一个持久化对象里
- 不要为了自动同步体验把 key 重新存回本地
- 不要顺手重构无关的 UI、卡片和图标逻辑
