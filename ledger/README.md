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
| 本地存储 | `localStorage['ledger.v1']`，单键存整个 state；**开了应用锁后改为 PIN 派生的 AES-256-GCM 信封**（未开锁仍是明文）。回收站 `ledger.trash` 同密钥同规则。主题 `ledger.theme`、打码开关 `ledger.mask`、风格 `ledger.skin` |
| 备份加密 | PBKDF2-HMAC-SHA256（310000 轮）派生 AES-256-GCM，12 字节随机 IV + 16 字节 tag |
| 密钥生命周期 | 只在内存派生，**不写 localStorage / sessionStorage / URL**；解锁后内存持有，锁屏或切后台立即丢掉；导出/导入会话结束即丢弃 |
| 应用锁 | PIN 走 PBKDF2（120000 轮）加盐哈希存盘；哈希只用于校验，账本另用 PIN 经 PBKDF2（310000 轮）派生的密钥加密。**6-8 位**（4 位在 GPU 上对 310000 轮是秒级）；锁屏或切到后台时丢掉内存里的 state、回收站与密钥、清空 DOM 明文；失败 3 次后从 5s 起翻倍延迟，上限 5 分钟；计数与等待期也在本地，重启应用绕不过 |
| 关锁顺序 | 先把明文写盘成功、再摘锁。反过来一旦 `setItem` 失败或进程被杀，盘上留下加密信封，下次启动当明文解析失败 → 空库 |
| 截屏防护 | 安卓壳设 `FLAG_SECURE`，最近任务缩略图与截屏都拿不到界面内容 |
| 备份 / 同步密码 | 下限 8 位（4 位数字在 GPU 上对 310000 轮 PBKDF2 是分钟级，备份文件一旦外流等于没加密） |
| 同步凭据 | GitHub token / WebDAV 账号密码只在内存，请求走 header（Bearer / Basic），**不进 URL** |

加密原语在 `backup-crypto.js`（UMD，可被 Node 直接 require），同步协议在 `sync.js`，锁在 `applock.js`。

**这个工具不存完整密码。** 备注字段的示例就写明了用法：记前几位和后几位，中间用省略号代替
（`Ab…yz`），看到能想起来就够了；完整密码交给手机系统的密码管理器。真要存完整密码，
用「导出加密备份」那套 PBKDF2 + AES-256-GCM，而不是写在备注里。

## 外观风格

菜单 →「风格」可在四套皮肤间切换，立即生效，刷新后保留（`ledger.skin`）：

| 皮肤 | 气泡 | 默认深浅 |
|---|---|---|
| 默认 | 1.0 的浅灰底 / 深色 `#111114`，强调色金属灰 `#5a626c` | 浅 |
| 夜光 | 深色玻璃 + 霓虹粉 / 青 | 深 |
| 软糖 | 暖白大圆角 + 糖果粉 | 浅 |
| 酸柠 | 硬边工具感 + 酸柠绿 | 浅 |

每套皮肤都自带浅色与深色，右上角的深浅色按钮继续控制当前皮肤。字体在 `fonts/`（Smiley Sans、Syne、Nunito、Instrument Sans），只在对应皮肤下加载；新增字体或皮肤要同时更新 `sw.js` 的 `SHELL` 和 `apk/build-www.py` 的 `KEEP`。

## 站点目录

`sites.js` 是 913 个主流站点与 AI 服务（15 个分类），纯数据、UMD，Node 可直接 require。
它同时干三件事：选择器的一键列表、筛选页签的分类次序、导入时的归类与配色来源。

| 分类 | 条数 | | 分类 | 条数 |
|---|---|---|---|---|
| 社交 | 46 | | 工具 | 54 |
| 内容 | 100 | | 开发 | 66 |
| AI | 68 | | 设计 | 31 |
| 购物 | 69 | | 游戏 | 50 |
| 金融 | 103 | | 教育 | 45 |
| 生活 | 84 | | 政务 | 18 |
| 出行 | 92 | | 海外 | 15 |
| 效率 | 72 | | | |

### 别名：用户嘴上怎么叫，就写什么

第 5 个字段是别名，逗号分隔，选填。它的存在理由很直接：站点表里叫 `X`，但没人会去搜 `X`——
都搜「推特」。只按名称匹配的话，用户会以为目录里没有这个站。

```
['X', 'x.com', '社交', '#000000', '推特,Twitter,小蓝鸟,x.com'],
```

别名同时喂给两处：选择器的搜索框（靠别名命中时，结果里会把那个别名标出来，免得搜「推特」出来个 X 让人莫名其妙），
以及导入解析（表格里写「推特」「油管」「某宝」都能认出对应站点）。别名也要唯一，
`sites.js` 加载时和 `test-sites.cjs` 都会查，两个站抢同一个别名会让导入结果取决于遍历顺序。

这套别名机制是补海外站点时顺手立起来的，因为翻出一个老问题：别名原本在 `import-parse.js` 里
单独维护一份，其中「推特」指向 `Twitter`、而站点表里叫 `X`，这条别名一条也命中不了；
`vivo` / `oppo` / `腾讯` 三条指向的站点压根不在表里。也就是说那份别名表一直是半失效的，
还没测试覆盖。现在别名跟着数据走，有查重，有测试，不会再出现这种「写了但不生效」。

大陆主流 App 是按「能不能用微信/手机号关联登录」这一条补的——这类站点的账号几乎都靠
微信或手机号，在账号簿里出现频率最高。补进来的分几类：邮箱本体（QQ邮箱、163、126、阿里邮箱，
它们本身就是身份载体）、出行（国航/东航/南航/海航/深航/吉祥、途家、一嗨、神州租车）、
生活（瑞幸、星巴克、麦当劳、肯德基、蜜雪冰城、奈雪、海底捞、Keep、水滴筹、阿里健康、京东健康）、
金融（招商/国泰君安/银河/广发/海通证券、蛋卷基金、随手记、分期乐、京东白条、六家城商行）、
效率（问卷星、腾讯问卷、金数据、Teambition、蓝湖、MasterGo、即时设计、泛微、致远）、
教育（知网、万方、维普、腾讯课堂、网易云课堂、扇贝、墨墨）、
政务（浙里办、随申办、粤省事、i深圳、北京通、电子社保卡、电子税务局、国家反诈中心）。

**同名同域会打架，加条目时注意**：`test-sites.cjs` 查重域名，因为导入按域名认站。
同一集团共用一个域名时（猿辅导 / 小猿搜题都走 yuanfudao.com），子品牌那条要留空域名，
否则导入会被并到母品牌名下。顺手修了一处老错误：`华泰证券` 的域名本来就填成了
`htsec.com`，那是海通证券的，华泰是 `htsc.com.cn`。

海外站点是第二轮补的，原则同上：按「这东西在不在日常账号清单里」筛，不追求穷举。
内容一块补得最厚（流媒体 Hulu / Paramount+ / Peacock / Apple TV+ / Crunchyroll，
音乐 Bandcamp / Tidal / Deezer，新闻 NYT / 卫报 / BBC / 路透 / 彭博 / WSJ / 经济学人，
创作者变现 Patreon / OnlyFans / Ko-fi），金融补了美国主流银行、券商与加密交易所，
出行补了欧美航司与酒店集团、租车、比价（Kayak / Skyscanner / Trivago），
工具补了密码管理器与 VPN（1Password / Bitwarden / NordVPN / ExpressVPN），
开发补了 Kaggle / Colab / Terraform / Grafana / Hacker News 与几个安全练习平台。

加子域要留神：`docs.google.com`、`music.youtube.com`、`tv.apple.com` 这类既是独立服务、
又是父站子域。导入按域名匹配时长的键先命中并吃掉文本，短的（`google.com`）会被负向断言
（前面不能是点）挡住，所以不会一条记录被拆成两条——但这依赖于「键按长度降序」和那条断言，
改匹配逻辑时得一起看。

批量加站用 `python tools/add-sites.py`（改脚本里的 `NEW` 映射再跑），它按分类段落插到末尾，
插完由 `test-sites.cjs` 兜住格式和重名重域。

字段是 `[名称, 域名, 分类, 品牌色]`。**名称是主键**：导入按名称匹配站点，历史数据靠它找回域名和配色，
所以加条目时不能改已有名称。`test-sites.cjs` 会在加载和测试时查重名、重域名、未知分类、非法配色，
`import-parse.js` 的 `categorize()` 也优先查这张表，查不到才落到关键词表。

分类次序是「更多」展开后的排列次序，也是选择器里的顺序，AI 排第三——这是最常被问的一类。加新分类要同时改
`CATEGORIES` 和 `import-parse.js` 的 `RULES`，否则导入时会出现筛不到的分类。

## 按身份看

第三个页签「按身份」回答一个具体问题：**这个邮箱/手机号到底注册过哪些站**。

每个身份一张卡，卡里列出关联到它的网站，卡按站点数从多到少排；没挂身份的记录单独一桶，
用来回头补关联。点卡标题折叠，折叠状态只放内存（`ui.closed`），不落 localStorage——
它不是数据，重启后全展开更好找。

**顶栏只放软件名。** 标题下面原来挂着一行「N 个身份 · N 个网站与 App」，撤掉了：
那是每次打开都要略过的数字，而具体数量点开就能看到（卡包的分段控件、站点页的分类页签
都自带计数）。少一行字，标题本身反而站得住。

**「标签」是可选项，不是输入框。** 它存在的意义是让人在同类型身份里一眼分开——
「主力邮箱」和「小号邮箱」哪张卡是哪个。如果让人自由输入，同一个意思会写成
「主力」「主号」「常用」三种，这个字段就失去分辨作用了。所以固定成一组按钮：
不设 / 主力 / 小号 / 工作 / 生活 / 家人 / 学校 / 游戏 / 海淘，点一下即可。
编辑老数据时，若原来的标签不在这一组里（早期手写的），会作为**额外选项**排在最前面
并保持选中，不会因为改成固定选项就把用户写过的标签静默抹掉。

**共用的站点只完整出现一次。** 两个邮箱都注册过 GitHub 时，它关联着两条身份，
如果每张卡都铺一遍，同一行会在页面上重复好几次，看着像数据重复。所以按卡片顺序
（站点多的在前）第一次完整显示，后面的卡把它收成一行「另有 N 个与上方共用 · GitHub」，
点开能展开成完整行。卡片右上角的数字仍然是**真实总数（含共用）**，不是折叠后的条数——
数字得对得上「这个身份到底注册过几个站」。

数据层本来就是一条记录多个 `identityIds`，导入时同站不同邮箱也会合并成一条（只补关联），
所以站点页和搜索结果从来不会重复；只有这个「一站多身份」的视图需要额外处理。

**导入合并用的 key 必须和落库后一致。** 这里踩过一个真机上才发现的坑：表格里常常只有站名、
没有域名，域名是落库时才从站点表补的。原来的代码直接拿 `rec.domain` 算比对 key，空域名就成了
`n:github`，而已有记录的 key 是 `d:github.com`——两边对不上，同一个站被建成两条，
站点页和按身份视图里都能看见重复。现在先算出「落库后会用哪个域名」再算 key，
并且额外按名称兜一层，遇到老数据里域名空着的同站记录会顺手把域名补上。

打码开启时身份名走 `mapNames()` 那套「类型 + 序号」（邮箱 1、邮箱 2），
否则两个邮箱打出来都是等长圆点，光靠颜色分不清。

## 搜、收藏、回收站

站点页顶部是搜索框，下面是分类页签和排序条。

分类有 15 个，一字排开时常用的几个反而要横向滚着找，所以页签默认只露 **4 个**：
「全部」+ 导航用的三个（默认 社交 / AI / 购物），其余全收进「更多」。
点「更多」不是横向滑，而是**换行铺开**——展开就该一次看全；再点「收起」回到一行。
选中的分类如果本来被折叠，会自动留在可见处，否则用户看不出自己在哪一格。

钉住哪几个由用户定：展开后点「改常用」，勾选后存进 `localStorage['ledger.catPins']`。
顺序按目录次序排，不按点击次序，免得每次改完位置都在跳；存的值里若有不存在的分类
（目录改过名），读取时会被过滤掉，不会钉出一个空页签。「全部」固定占第一格，不占名额。

选择器弹层里的分类栏是同一套逻辑，两处一起变。
窄屏上 5 个格子要挤在一行：`13px` 的内边距会溢出十几像素把「更多」挤出屏幕，
所以收到 `10px`，并把横向滚动条藏掉（仍可滚，只是不画那条灰线）。

搜索在本地内存里做，几十上百条不需要防抖：空格分词、**多词是 AND**、大小写不敏感，
字段覆盖站点名、域名、账号、备注、分类，外加**它关联的那些身份**——所以搜一个邮箱，
它注册过的所有站会一起出来。命中的词包 `<mark>`（先转义再插标签），跨字段的 AND
在单行上只亮它自己的那部分词，否则搜「某邮箱 + 开发」会得到一行毫无高亮的结果。
桌面端按 `/` 跳进搜索框，`Esc` 清空。搜不到明确说没找到，不退化成一屏全部。

收藏（`fav`）是站点上的一个布尔字段，跟其它字段一样走 `touch()` 参与同步合并。
收藏的站永远置顶，行左再加一道强调色描边，扫列表时不用盯着星星看。

排序四档：最近更新（默认）、名称（`zh-CN` 拼音序，汉字排在拉丁字母前）、分类、自定义。
排序是显示偏好，单独存 `ledger.sort`，换个页签回来不会被重置。

**拖动排序**（`自定义` 档）。原来的实现只挂 HTML5 的 `dragstart/drop`，触摸屏上
`dragstart` 根本不触发，手机里一根手指拖不动——桌面端一直正常，所以这个问题藏了很久。
现在是自己实现的指针拖拽：

| 输入 | 起拖条件 |
|---|---|
| 鼠标 | 按下后移动 5px |
| 触摸 | 长按 350ms（立刻起拖会和列表滚动抢手势） |

长按期间手指移动超过 8px 就判定为「在滚列表」，放弃这次拖拽。起拖后走 `touchmove`
的 `preventDefault()`（监听器必须非 passive）把页面滚动按住，并在 `body` 上挂 `dnd-lock`
禁掉长按选字和系统菜单。落位是实时的（越过分界线就把元素 `insertBefore` 过去），
松手时读 DOM 顺序写回 `order`，只 touch 真正变过的条目，拖回原处则不写盘。

只有「自定义」档能拖站点：别的排序里拖一下会被立刻排回去，等于骗人。身份卡片（`.wcard`）
不受这条限制，它的顺序一直是 `order` 决定的。落位写回只针对可见行——被搜索或分类筛掉的
条目留在原槽位，否则拖一次就把它们全挤到末尾了。

删除不再直接消失：身份和站点都会把快照推进回收站（`ledger.trash`，**只在本机**，
不进同步 state——它是防手滑的安全网，不该让墓碑跟着上云）。保留 30 天或攒到 50 条
自动清，菜单里有角标显示条数。恢复时清掉墓碑、把站点重新挂回原来的身份，如果同步
已经把同 id 的条目带回来，就不重复插入。

两个不可逆的入口——「清空回收站」和「清空全部数据」——都要过一道 `verifyDanger()`：
开了应用锁就验 PIN（**走 `AppLock.verify`，和锁屏共用失败计数与等待期**，否则从这里
能无限试 PIN，等于把锁的惩罚绕开了）；没开锁就没有可验证的秘密，退一步要求手打确认词
（「清空」/「删除」），词不对按钮不可点。清空全部数据会连回收站一起清掉——它是账号值与
备注的完整快照，留着等于「清空」了还残留一份旧记录。

回收站本身也属于敏感数据（`ledger.trash`），所以它跟主账本用同一把密钥：开了应用锁就加密
存放，**解锁之前不读进内存**，锁定时连同 `state` 一起清空。关掉应用锁时先把它按明文写回，
再摘锁——否则它会在盘上留成一份没有密钥可解的密文。老版本留下的明文回收站会在下次解锁时
就地迁移成密文。

「待整理」是个开关式页签，只在真有东西挂着时出现：筛出没关联身份的站点。按身份页顶部
还是一条摘要（几个站没关联、几个身份还没站点），点「去整理」直接跳到筛好的站点页。

点域名弹确认后打开那家网站。这里有个**只能真机验、桌面浏览器测不出**的坑：Capacitor 的
WebView 没开 `setSupportMultipleWindows`、也没实现 `onCreateWindow`，`target="_blank"` 的
链接点下去直接被吞掉，连 `shouldOverrideUrlLoading` 都不触发。所以原生壳里改走
`location.href`（由 `bridge.launchIntent()` 交给系统浏览器），浏览器/PWA 里才用
`window.open(url, '_blank', 'noopener')`。

搜索/排序/回收站的纯逻辑都在 `query.js`（UMD，Node 可直接 require），测试是
`tools/test-query.cjs`（35 例），端到端是 `tools/search-trash-check.py`（30 项，
真浏览器：搜索各字段、高亮、无结果、收藏置顶、排序、待整理、点域名弹确认、回收站进出）。

## 导入表格与记事本文档

菜单里的「导入备份 / 表格 / 文本」和直接把文件拖进窗口都走同一个入口，按扩展名分流：

| 文件 | 处理 |
|---|---|
| `.json` | 当备份还原；加密信封先要密码，然后按逻辑时钟合并 |
| `.csv` / `.tsv` | 解析表格：认表头（网站/账号/邮箱/手机/域名/分类/备注，中英文都认），认不出就按内容猜列（含 `@` 的是邮箱列、11 位数字是手机列、第一列当站名） |
| `.txt` / `.md` / `.log` | 自然文本：按空行分段，扫站点表（含「B站」「某宝」「油管」这类别名）与裸域名，段落里的邮箱/手机号归给这一段认出的站点；行内自带身份的只关联本行 |

归类优先取站点表（`sites.js` 的 `PRESETS`，两边不各维护一份），表里没有的按 `import-parse.js`
里的关键词表落到 社交/内容/购物/金融/出行/生活/工具/效率/开发/游戏/AI/海外/设计/政务/教育，
都没命中就是「其他」。表格里有分类列时以单元格为准。

导入先出预览（认出多少身份、多少网站、几条能自动关联、分类分布），确认才落库，
落库后 toast 上有「撤销」。已存在的身份按 `类型:值` 去重，已存在的站点按域名（无域名用名称）
合并，只补关联、不重复建条目。文件上限 5MB。

表格里的站名会先查站点目录：写「推特」「油管」「某宝」这类俗称，落地成 `X` / `YouTube` / `淘宝`，
域名和分类一并从目录取。对不上目录的名字（自己起的站名）原样保留。

解析逻辑在 `import-parse.js`（UMD，Node 可直接 require），测试是 `tools/test-import.cjs`
（14 例），端到端是 `tools/import-doc-check.py`（真浏览器投递 CSV 与 txt，断言预览、归类标签、
关联、关系图连线、撤销、库非空时重复导入不建第二条、俗称落地成正式站名）。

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
bash tools/test-all.sh              # 九套本地：crypto / sync / transport / lock / crossdevice / gist-cleanup / import / sites / query
bash tools/test-all.sh --online     # 再加 gist-config（真调 GitHub API，需 GH_TOKEN 与 SYNC_PASS）
```

单跑：

```bash
node --check app.js && node --check sync.js   # 语法
node tools/test-crypto.cjs                    # 加解密往返、错密码、独立 PBKDF2 交叉验证
node tools/test-import.cjs                    # 表格/文本解析、归类、关联、去重、俗称、异常输入
node tools/test-sites.cjs                      # 站点目录体检：格式、重名、重域名、别名唯一、分类一致性
node tools/test-query.cjs                      # 搜索分词/跨字段命中/高亮转义/四档排序/回收站过期
node tools/test-sync.cjs                      # 时钟覆盖、平局、墓碑、链接清理
node tools/test-transport.cjs                 # mock fetch：Gist/WebDAV 鉴权、ETag/412/404
node tools/test-lock.cjs                      # PIN 失败递增延迟、等待期不可绕过、重启后仍生效
node tools/test-crossdevice.cjs               # 假 Gist：第二台设备采信云端 salt 后才能解开并合并
python tools/test-gist-cleanup.py             # 假接口：备份/还原分支，含「原本没库时删掉新建的 gist」
python tools/gist-config.py                   # 真 Gist 端到端；自带备份，跑完把真实库写回原样
```

### 提交前自动跑

`core.hooksPath` 指向 `tools/git-hooks`，提交到代码时自动跑九套，失败即中止。
**新克隆的仓库要先执行一次**，否则钩子静默不生效：

```bash
git config core.hooksPath ledger/tools/git-hooks
```

只在改到 `ledger/*.js|css|html` 或 `apk/*.py|js|gradle|xml` 时触发，纯文档和截图的提交直接放行。
`--online` 那套不进钩子（要令牌、40 秒），需要时手动跑。

断网实测（需先起上面的 http.server，再启动调试浏览器）：

```bash
python tools/offline-check.py                 # 断言 SW 已接管、25 个 shell 资源（含字体）已缓存、离线可完整渲染
python tools/group-view-check.py              # 真浏览器：按身份分组、未关联桶、折叠状态在重渲染后保持
python tools/sites-ui-check.py                # 真浏览器：选择器渲染 900+ 条、分类切换、中英域名/俗称搜索、选中落地
python tools/search-trash-check.py            # 真浏览器：搜索/高亮/收藏置顶/排序/待整理/点域名/回收站进出/两个清空入口的二次验证
python tools/drag-check.py                    # 真浏览器：鼠标拖动、触摸长按拖动、滑动不误触、按钮上不起拖
python tools/groups-shared-check.py           # 真浏览器：目录补充、按身份视图共用站点去重、备注示例
```

## 真机测试

桌面调试浏览器测不出原生壳里的事，这类问题只能在设备上验。前置：

```bash
ADB=../apk/toolchain/android-sdk/platform-tools/adb.exe
$ADB install -r ../apk/dist/ledger-1.1-*.apk
# 看 WebView 的调试 socket（名字带进程号，每次启动都变）
$ADB shell cat /proc/net/unix | grep devtools
$ADB forward tcp:9333 localabstract:webview_devtools_remote_<pid>
```

注意 `capacitor.config.json` 里 `webContentsDebuggingEnabled` 默认是 **false**，调试时临时改 true
重打包，验完记得改回去（正式包不能留这个口子）。

```bash
python tools/device-check.py        # 布局、触控尺寸、搜索、点域名走系统浏览器
python tools/device-drag.py         # 真手势拖动（系统级输入注入）
python ../apk/device-danger-verify.py  # 两个清空入口的二次验证：确认词/PIN 校验、取消不动数据、开锁后要 PIN
python ../apk/s25-ui-test.py        # 边到边 safe-area、主题切换、输入框可见、清库二次验证
python ../apk/s25-export-test.py    # 导出加密备份真的落盘（核对 Download 里的文件）
python ../apk/s25-import-e2e.py     # 5 位 PIN 严格被拒 + 导入备份端到端还原
python ../apk/s25-lock-import-test.py  # 应用锁开启、回收站转密文
```

**这套脚本验出来的、桌面端发现不了的问题**（都已修）：

1. `target="_blank"` 在 Capacitor 的 WebView 里被吞掉——它没开 `setSupportMultipleWindows`。
   外链必须 `location.href`（走 `bridge.launchIntent()` 交系统浏览器），浏览器里才用 `window.open`。
2. 站点列表在 384px 视口里横向溢出 46px：`display: grid` 的隐式列是 `auto`，内容
   min-content 一大就把整列撑出容器（真机 Chrome 87 的圆点比桌面宽，正好越线）。
   所有竖向列表改成 `grid-template-columns: minmax(0, 1fr)`。
3. 打码的长串圆点没有断行机会，会把行顶宽或折成两行。加 `max-width + ellipsis + nowrap`。
4. 点域名的按钮外面多套了一层 `<span class="site-domain">`，`::after` 的 ↗ 画了两遍。

**真机测试的两个坑**：

- 这台设备（Android 11 / WebView 87）的 CDP 桥只放行鼠标注入，`Input.dispatchTouchEvent`
  发进去页面收不到（鼠标的 `pointerdown` 能收到，`touchstart` 收不到）。真触摸要走系统级
  `adb shell input motionevent DOWN/MOVE/UP`，那才是真手指路径。
- 算点击坐标不能拿「屏幕高 − 视口高」估偏移：软键盘弹出时视口从 801 缩到 468，落点直接跑到
  屏幕外。要从 `uiautomator dump` 里取 WebView 的真实 `bounds`，并先确保键盘已收起。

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
底色的六个色标在四个地方各存了一份，改动时一起改：`ledger/icon.svg`、`ledger/tools/make-icons.cjs`
的 `BG_STOPS`、`apk/android/app/src/main/res/drawable/ic_launcher_bg_gradient.xml`、
`apk/make-android-icons.cjs`（它从 `BG_STOPS` 读，只有 splash 的采样依赖它）。

### 金属灰底色的三个约束

配色是 B 方案「窄高光带」，不是平滑渐变。选它是因为平滑渐变出来是磨砂塑料，
金属的反光是「顶部一道窄而亮的带 → 迅速沉下去 → 底部因地面反射微提」，差别全在色标的分布而不是色相。

1. **8% 处必须有那道窄高光带**（`#c4cad2`）。把首尾拉成线性插值，金属感立刻消失。
2. **白线条落点必须够暗**。卡片是 3.4/64 的细描边，底色亮了白线就发虚。
   `node tools/check-contrast.cjs` 逐点算 WCAG 对比度，五个实测落点当前是 5.8–8.4:1，全部达标；
   改动色标后跑一遍，低于 4.5:1 就会报警。
3. **顶边 0% 处要比高光带更暗**，形成「暗边包亮带」的轮廓。否则在白桌面上图标会化进背景。
   当前顶边 `#9aa2ac` 对纯白 2.58:1，边界可辨。

`node tools/icon-preview.cjs` 出多尺寸 × 多底色的对照图；`node tools/metal-variants.cjs` 是当初
A/B/C/D 四方案的对比（留着方便以后重新挑）。

安装对话框的预览图（`manifest.screenshots`）另生成：

```bash
python -m http.server 8768 --bind 127.0.0.1   # 另开一个终端，仍在 ledger/ 下
python tools/make-screenshots.py              # 需调试浏览器（CDP 9222）
```

它先抓真实界面（按 `.app` 包围盒裁切，存 `tools/raw-*.png`），再排进 `tools/install-banner.html` 的构图，输出 `screenshot-wide.png` 1280×720 与 `screenshot-narrow.png` 720×1280。**manifest 里声明的 sizes 必须和成品实际像素一致**，否则 Chrome 会忽略那张图。

## 约束（改代码前先看）

1. `index.html` 有 CSP meta：`script-src 'self'`。新增脚本必须走外链，内联事件一律不可用。
2. `style-src` 含 `'unsafe-inline'`，因为关系图连线要在 JS 里拼 `stroke` 等样式。
3. **改任何 shell 资源都要 bump `sw.js` 的 `CACHE`**（当前 `ledger-v49`），否则已有客户端会一直跑旧代码。
4. 关系图的连线样式写在 `app.js` 模板字符串里，不在 CSS 里；身份配色是 `styles.css` 的 `--id-1..8`，深浅两套都要配。
5. 令牌、派生密钥不得写入 localStorage / sessionStorage / URL。

## 目录

```
index.html   结构 + CSP
styles.css   全部视觉（1.0 token 在 :root 与 [data-theme=dark]；夜光/软糖/酸柠在文件末尾按 data-skin 分块）
fonts/       皮肤字体（woff2），只在对应皮肤下加载
sites.js     站点目录：913 个主流站点与 AI 服务，含别名，纯数据（UMD，Node 可直跑）
app.js       数据层、CRUD、卡包、按身份分组、关系图、打码、导入导出、同步面板、回收站
import-parse.js 表格/文本解析、归类与关联建议（UMD，Node 可直跑）
query.js     搜索分词/高亮/排序/回收站策略，纯函数（UMD，Node 可直跑）
backup-crypto.js / sync.js / applock.js
sw.js        cache-first shell
manifest.webmanifest
guide.html   分享链接的访问说明（cookie 机制、curl 写法）
tools/       图标生成、横幅构图、测试、断网实测、测试数据
```
