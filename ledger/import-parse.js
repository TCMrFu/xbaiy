// 把用户丢进来的表格 / 记事本文档，解析成「身份 + 网站账号」两张表，并给出归类与关联建议。
// 浏览器与 Node 共用（UMD）。这里只做纯解析，不碰 localStorage、不碰 DOM。
// 调法：ImportParse.build(text, { filename, presets })
//   presets 由调用方传入（app.js 的 PRESETS），避免站点表在两边各维护一份。
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ImportParse = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // ---------- 归类知识 ----------
  // 站点表里没收录的，靠关键词落到分类上。顺序无意义，取命中的最长词。
  const RULES = [
    ['社交', ['微信', 'weixin', 'qq', '微博', 'weibo', '抖音', 'douyin', '快手', 'kuaishou', '小红书', 'xiaohongshu',
      'bilibili', '哔哩', '知乎', 'zhihu', '豆瓣', 'douban', '贴吧', 'tieba', '论坛', 'forum', 'twitter', 'x.com',
      'facebook', 'instagram', 'telegram', 'discord', 'whatsapp', 'line', 'threads', 'mastodon', '社交', '聊天', '社区']],
    ['内容', ['视频', '音乐', '影视', '阅读', '小说', '直播', '网易云', 'music.163', '爱奇艺', 'iqiyi', '优酷', 'youku',
      '腾讯视频', 'v.qq', '芒果', 'mgtv', 'netflix', 'spotify', 'youtube', 'podcast', '播客', '内容', '影评', '动漫']],
    ['购物', ['淘宝', 'taobao', '天猫', 'tmall', '京东', 'jd.com', '拼多多', 'pinduoduo', '闲鱼', 'goofish', '苏宁',
      'sunin', '唯品会', 'vip.com', '亚马逊', 'amazon', 'ebay', 'shein', 'temu', '购物', '商城', '电商', '超市', '外卖商城']],
    ['金融', ['银行', 'bank', '支付', 'pay', '信用卡', '证券', '股票', '基金', '保险', 'insur', '支付宝', 'alipay',
      '微信支付', 'paypal', '招商', 'cmbchina', '工商', 'icbc', '建设银行', 'ccb.com', '中国银行', 'boc.cn', '农业银行',
      'abchina', '花呗', '借呗', '白条', '理财', '钱包', 'wallet', '贷款', '金融', 'stripe', 'wise', 'revolut']],
    ['出行', ['携程', 'ctrip', '去哪儿', 'qunar', '12306', '滴滴', 'didi', '高德', 'amap', '百度地图', '机票', '酒店',
      '出行', '铁路', '航空', 'uber', 'lyft', 'airbnb', 'booking', 'agoda', '地铁', '公交', '打车']],
    ['生活', ['美团', 'meituan', '饿了么', 'ele.me', '大众点评', 'dianping', '外卖', '团购', '生活', '家政', '维修',
      '快递', '菜鸟', '顺丰', '速运', '物业']],
    ['工具', ['网盘', '云盘', '笔记', '翻译', 'dropbox', 'onedrive', '百度网盘', 'pan.baidu', '阿里云盘', 'alipan',
      '坚果云', 'evernote', '印象笔记', 'notion', '石墨', '扫描', '工具', '解压', '输入法', 'cleaning', 'pcloud']],
    ['效率', ['飞书', 'feishu', '钉钉', 'dingtalk', '企业微信', 'work.weixin', '腾讯会议', 'meeting.tencent', 'zoom',
      'slack', 'teams', '文档', '表格', '日历', '待办', '效率', '办公', '项目管理', 'okr', '审批']],
    ['开发', ['github', 'gitlab', 'gitee', 'npm', 'pypi', 'docker', '云服务', '服务器', '域名', '开发', '代码', '部署',
      'vercel', 'netlify', 'cloudflare', 'aliyun', 'aliyun.com', 'tencent cloud', 'aws', 'azure', 'gcp', 'hosting',
      'stackoverflow', '掘金', 'juejin', 'csdn', '服务器托管', 'cdn', 'sentry', 'figma api']],
    ['游戏', ['游戏', 'game', 'steam', 'epic', 'playstation', 'xbox', 'nintendo', 'switch', '手游', '网易游戏',
      '米哈游', 'mihoyo', '原神', '崩坏', '腾讯游戏', 'riot', 'battlenet', 'blizzard', 'ubisoft', 'taptap']],
    ['AI', ['chatgpt', 'openai', 'claude', 'anthropic', 'gemini', 'bard', 'deepseek', 'kimi', 'moonshot', '豆包',
      'doubao', '通义', 'tongyi', '文心', 'yiyan', 'midjourney', 'stable diffusion', 'huggingface', '大模型', 'ai']],
    ['海外', ['google', 'gmail', 'apple', 'icloud', 'microsoft', 'outlook', 'hotmail', 'live.com', 'yahoo', 'proton',
      'amazon web', '海外', '境外']],
    ['设计', ['figma', 'canva', 'sketch', 'adobe', 'photoshop', 'illustrator', '设计', '素材', 'unsplash', 'behance',
      'dribbble', 'iconfont', '稿定']],
    ['政务', ['政务', '社保', '医保', '公积金', '税务', '个税', '交管', '12123', 'gov.cn', '护照', '签证', '出入境']],
    ['教育', ['教育', '学习', '课程', '学堂', 'mooc', 'coursera', 'udemy', 'duolingo', '多邻国', '考试', '题库', '学校']]
  ];

  // 表格里常见的列名。命中即认列，认不出就按内容猜。
  const COLUMN_ALIASES = {
    site: ['网站', '站点', '平台', '应用', 'app', '名称', '服务', '产品', 'site', 'service', 'platform', 'name', 'title'],
    account: ['账号', '帐户', '账户', '用户名', '登录名', '登录账号', 'account', 'username', 'user', 'login', 'handle', 'id'],
    email: ['邮箱', '电子邮件', '邮件', 'email', 'e-mail', 'mail'],
    phone: ['手机', '手机号', '手机号码', '电话', '电话号', 'mobile', 'phone', 'tel', 'telephone'],
    domain: ['域名', '网址', '链接', 'url', 'domain', 'website', 'link'],
    category: ['分类', '类别', '类型', '标签', '分组', 'category', 'type', 'tag', 'group'],
    notes: ['备注', '说明', '注释', 'note', 'notes', 'remark', 'comment', 'memo']
  };

  const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
  const PHONE_RE = /(?<!\d)(?:\+?86[-\s]?)?(1[3-9]\d{9})(?!\d)/g;
  const URL_RE = /https?:\/\/[^\s,，、;；)）\]】"'<>]+/gi;
  const BARE_DOMAIN_RE = /(?<![\w@.-])(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+(?:com|cn|net|org|io|co|app|me|tv|xyz|top|info|site|cc|so|dev|ai|us|uk|jp|hk|tw|biz|online|shop|wiki|link|page|cloud|tech|store|vip|club|fun|pro|mobi|edu|gov)(?:\.cn)?(?![\w-])/gi;

  // ---------- 小工具 ----------
  const norm = s => String(s ?? '').replace(/\u00a0/g, ' ').trim();
  const lower = s => norm(s).toLowerCase();
  const stripScheme = u => String(u).replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/.*$/, '');

  function domainOf(s) {
    const t = norm(s);
    if (!t) return '';
    const m = t.match(/https?:\/\/[^\s/]+/i);
    if (m) return stripScheme(m[0]).toLowerCase();
    const b = t.match(BARE_DOMAIN_RE);
    return b ? stripScheme(b[0]).toLowerCase() : '';
  }

  // 手机号统一成 11 位；邮箱转小写。作为身份去重的键。
  function normValue(type, v) {
    const t = norm(v);
    if (type === 'email') return t.toLowerCase();
    if (type === 'phone') return t.replace(/\D/g, '').slice(-11);
    return t;
  }

  function detectKind(v) {
    if (EMAIL_RE.test(v)) { EMAIL_RE.lastIndex = 0; return 'email'; }
    EMAIL_RE.lastIndex = 0;
    const digits = norm(v).replace(/\D/g, '');
    if (/^1[3-9]\d{9}$/.test(digits)) return 'phone';
    return null;
  }

  // 站点表优先（名称或域名都算），对不上再走关键词。
  function categorize(name, domain, presetCategory, presets) {
    if (presetCategory && presetCategory !== '其他') return presetCategory;
    const n = lower(name);
    const d = lower(domain);
    if (presets) {
      // 先精确匹配名称，再精确匹配域名，最后才退到包含匹配。
      // 顺序很重要：目录里有单字母站名（X），一旦先跑包含匹配，
      // Netflix、Xbox、Xmind 全被算进社交。
      const exact = presets.find(p => p[2] && lower(p[0]) === n);
      if (exact) return exact[2];
      if (d) {
        let hit = null;
        for (const p of presets) {
          const pd = lower(p[1] || '');
          if (!p[2] || !pd) continue;
          // 域名取最长匹配：docs.google.com 归 Google Docs 而不是 Google
          if ((d === pd || d.endsWith('.' + pd)) && (!hit || pd.length > hit.len)) hit = { cat: p[2], len: pd.length };
        }
        if (hit) return hit.cat;
      }
      for (const p of presets) {
        const pn = lower(p[0]);
        if (!p[2] || pn.length < 2) continue;
        if (n.includes(pn)) return p[2];
      }
    }
    const hay = n + ' ' + d;
    let best = null;
    for (const [cat, words] of RULES) {
      for (const w of words) {
        if (hay.includes(w.toLowerCase()) && (!best || w.length > best.len)) best = { cat, len: w.length };
      }
    }
    return best ? best.cat : '其他';
  }

  // ---------- CSV / TSV ----------
  function sniffDelimiter(text) {
    const firstLine = text.split(/\r?\n/).find(l => l.trim()) || '';
    const tally = [',', '\t', ';', '|'].map(d => ({ d, n: firstLine.split(d).length - 1 }));
    tally.sort((a, b) => b.n - a.n);
    return tally[0].n > 0 ? tally[0].d : ',';
  }

  // 引号内的分隔符不算分隔符；"" 表示一个字面双引号。
  function parseTable(text) {
    const src = text.replace(/^\uFEFF/, '');
    const delim = sniffDelimiter(src);
    const rows = [];
    let row = [];
    let cell = '';
    let quoted = false;
    for (let i = 0; i < src.length; i++) {
      const c = src[i];
      if (quoted) {
        if (c === '"') {
          if (src[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
        } else cell += c;
        continue;
      }
      if (c === '"') { quoted = true; continue; }
      if (c === delim) { row.push(cell); cell = ''; continue; }
      if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; continue; }
      if (c === '\r') continue;
      cell += c;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return { rows: rows.filter(r => r.some(x => norm(x) !== '')), delim };
  }

  function mapHeader(cells) {
    const map = {};
    cells.forEach((c, i) => {
      const v = lower(c).replace(/[\s_\-()（）]/g, '');
      if (!v) return;
      for (const [key, aliases] of Object.entries(COLUMN_ALIASES)) {
        if (map[key] !== undefined) continue;
        if (aliases.some(a => v === a || v.includes(a))) { map[key] = i; return; }
      }
    });
    return map;
  }

  // 没有表头时按内容定位：含 @ 的是邮箱列，11 位数字是手机列，第一列当站名。
  function guessHeader(rows) {
    const sample = rows.slice(0, 20);
    const width = Math.max(...sample.map(r => r.length));
    const map = {};
    for (let i = 0; i < width; i++) {
      const col = sample.map(r => norm(r[i])).filter(Boolean);
      if (!col.length) continue;
      const emailHit = col.filter(v => /^[\w.+-]+@[\w-]+\.[\w.]+$/.test(v)).length;
      const phoneHit = col.filter(v => /^(\+?86)?[- ]?1[3-9]\d{9}$/.test(v.replace(/\s/g, ''))).length;
      const domainHit = col.filter(v => /^https?:\/\/|^[\w-]+(\.[\w-]+)+$/.test(v)).length;
      if (emailHit >= col.length * 0.6 && map.email === undefined) map.email = i;
      else if (phoneHit >= col.length * 0.6 && map.phone === undefined) map.phone = i;
      else if (domainHit >= col.length * 0.6 && map.domain === undefined) map.domain = i;
    }
    if (map.site === undefined) map.site = 0;
    return map;
  }

  const looksLikeHeader = cells => Object.keys(mapHeader(cells)).length >= 1 && !detectKind(cells[0] || '');

  // 站名或域名对上目录里的站点：返回正式名称与域名，对不上返回 null。
  // 精确匹配，不做包含匹配——「京东」不该吃掉「京东金融」。
  // 别名（每条第 5 字段）也算：表格里写「推特」「油管」「某宝」都归到 X / YouTube / 淘宝。
  function resolvePreset(raw, presets) {
    const k = lower(raw);
    if (!k) return null;
    const list = presets || [];
    const byName = list.find(p => lower(p[0]) === k);
    if (byName) return { name: byName[0], domain: byName[1] || '' };
    for (const p of list) {
      for (const a of String(p[4] || '').split(',')) {
        if (a.trim() && lower(a) === k) return { name: p[0], domain: p[1] || '' };
      }
    }
    const d = lower(stripScheme(k));
    const byDomain = list.find(p => p[1] && lower(p[1]) === d);
    if (byDomain) return { name: byDomain[0], domain: byDomain[1] };
    return null;
  }

  function tableToRecords(rows, presets) {
    if (!rows.length) return [];
    let map;
    let body;
    if (looksLikeHeader(rows[0])) { map = mapHeader(rows[0]); body = rows.slice(1); }
    else { map = guessHeader(rows); body = rows; }

    const records = [];
    for (const cells of body) {
      const at = k => (map[k] === undefined ? '' : norm(cells[map[k]]));
      const site = at('site');
      const account = at('account');
      const email = at('email');
      const phone = at('phone');
      const domainCell = at('domain');
      const catCell = at('category');
      const notes = at('notes');

      const domain = domainOf(domainCell) || domainOf(site);
      // 表格里常写俗称（「推特」「油管」），要归到目录里那个站，否则建出来的记录跟
      // 目录对不上号，拿不到域名和品牌色，也就不能按域名跟已有记录合并。
      const hit = resolvePreset(site, presets) || (domain ? resolvePreset(domain, presets) : null);
      const finalDomain = domain || (hit ? hit.domain : '');
      let name = site && !domain ? site : (site || domain);
      if (hit) name = hit.name;
      if (!name && !email && !phone) continue;

      const emails = new Set();
      const phones = new Set();
      if (email) (email.match(EMAIL_RE) || [email]).forEach(v => emails.add(normValue('email', v)));
      if (phone) (phone.match(PHONE_RE) || [phone]).forEach(v => phones.add(normValue('phone', v)));
      // 备注里写着的身份也算线索
      if (notes) (notes.match(EMAIL_RE) || []).forEach(v => emails.add(normValue('email', v)));
      if (notes) (notes.match(PHONE_RE) || []).forEach(v => phones.add(normValue('phone', v)));
      EMAIL_RE.lastIndex = 0; PHONE_RE.lastIndex = 0;

      records.push({
        name: name || finalDomain || [...emails][0] || [...phones][0] || '未命名',
        domain: finalDomain,
        handle: account || '',
        emails: [...emails].filter(Boolean),
        phones: [...phones].filter(Boolean),
        category: categorize(name, finalDomain, catCell, presets),
        notes
      });
    }
    return records;
  }

  // ---------- 记事本文档 ----------
  // 常见口语叫法，站点表里没有的在这里补一层。
  // 站点的叫法：名称、域名、别名（sites.js 每条的第 5 个字段）。
  // 别名原本在两边各维护一份，import-parse 里那份有几条指向不存在的站名
  // （「推特」指向 Twitter，而站点表里叫 X），一条也命中不了，所以统一放 sites.js。
  function knownSites(presets) {
    const list = [];
    for (const p of presets || []) {
      const name = p[0];
      const domain = p[1];
      if (name) list.push({ key: lower(name), name, domain: domain || '', isDomain: false });
      if (domain) list.push({ key: lower(stripScheme(domain)), name, domain, isDomain: true });
      for (const raw of String(p[4] || '').split(',')) {
        const a = lower(raw);
        if (a) list.push({ key: a, name, domain: domain || '', isDomain: false });
      }
    }
    // 长的先匹配，避免「京东」先于「京东金融」这类包含关系错位
    return list.sort((a, b) => b.key.length - a.key.length);
  }

  // 一行里能认出的站点：先认站点表（含别名），再认裸域名。
  // 邮箱要先整段挖掉，否则 zhang@qq.com 会被当成 QQ 站点。
  function sitesInLine(line, table, presets) {
    const out = [];
    let rest = ' ' + lower(line).replace(EMAIL_RE, ' ') + ' ';
    EMAIL_RE.lastIndex = 0;
    for (const s of table) {
      if (!s.key) continue;
      if (s.isDomain) {
        // 域名按标签边界匹配：前面不能是 @、字母数字或点，否则邮箱/子串会误命中
        const re = new RegExp('(?<![\\w@.-])' + s.key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\w-])');
        if (!re.test(rest)) continue;
        rest = rest.replace(re, ' ');
      } else {
        if (!rest.includes(s.key)) continue;
        rest = rest.split(s.key).join(' ');
      }
      out.push({ name: s.name, domain: s.domain });
    }
    const urls = line.match(URL_RE) || [];
    URL_RE.lastIndex = 0;
    for (const u of urls) out.push({ name: '', domain: domainOf(u) });
    if (!out.length) {
      const bare = line.match(BARE_DOMAIN_RE) || [];
      BARE_DOMAIN_RE.lastIndex = 0;
      for (const d of bare) {
        const dom = stripScheme(d);
        const preset = (presets || []).find(p => lower(p[1] || '') === lower(dom));
        if (preset) continue; // 站点表已经覆盖，别重复
        out.push({ name: dom, domain: dom });
      }
    }
    return out;
  }

  function textToRecords(text, presets) {
    const table = knownSites(presets);
    const records = [];

    // 空行分段。段内的身份视为一组：站点行没写身份时继承这一段，
    // 这样「我注册了淘宝、京东…… 邮箱 zhang@qq.com」这种一段话不会被拆散。
    for (const para of text.replace(/^\uFEFF/, '').split(/\r?\n\s*\r?\n/)) {
      const lines = para.split(/\r?\n/).map(norm).filter(Boolean);
      if (!lines.length) continue;

      const collect = line => {
        const emails = (line.match(EMAIL_RE) || []).map(v => normValue('email', v));
        EMAIL_RE.lastIndex = 0;
        const phones = [];
        let m;
        PHONE_RE.lastIndex = 0;
        while ((m = PHONE_RE.exec(line))) phones.push(normValue('phone', m[1]));
        PHONE_RE.lastIndex = 0;
        return { emails, phones };
      };

      const paraIds = { emails: new Set(), phones: new Set() };
      for (const line of lines) {
        const ids = collect(line);
        ids.emails.forEach(v => paraIds.emails.add(v));
        ids.phones.forEach(v => paraIds.phones.add(v));
      }

      for (const line of lines) {
        // 「#分类」或「分类：xxx」当显式分类线索
        const tagMatch = line.match(/[#＃]([\u4e00-\u9fa5A-Za-z]{2,6})/) || line.match(/(?:分类|类别|标签)[:：]\s*([\u4e00-\u9fa5A-Za-z]{2,6})/);
        const catHint = tagMatch ? tagMatch[1] : '';

        const own = collect(line);
        const emails = own.emails.length ? own.emails : [...paraIds.emails];
        const phones = own.phones.length ? own.phones : [...paraIds.phones];

        const sites = sitesInLine(line, table, presets);
        if (!sites.length) continue;
        for (const s of sites) {
          records.push({
            name: s.name || s.domain,
            domain: s.domain || '',
            handle: '',
            emails,
            phones,
            category: categorize(s.name || s.domain, s.domain, catHint, presets),
            notes: ''
          });
        }
      }
    }
    return records;
  }

  // ---------- 汇总 ----------
  function dedupeRecords(records) {
    const byKey = new Map();
    for (const r of records) {
      const key = r.domain ? 'd:' + lower(r.domain) : 'n:' + lower(r.name);
      const prev = byKey.get(key);
      if (!prev) { byKey.set(key, { ...r, emails: [...r.emails], phones: [...r.phones] }); continue; }
      // 合并线索：分类以非「其他」为准，身份取并集
      if (prev.category === '其他' && r.category !== '其他') prev.category = r.category;
      for (const e of r.emails) if (!prev.emails.includes(e)) prev.emails.push(e);
      for (const p of r.phones) if (!prev.phones.includes(p)) prev.phones.push(p);
      if (!prev.handle && r.handle) prev.handle = r.handle;
      if (!prev.domain && r.domain) prev.domain = r.domain;
    }
    return [...byKey.values()];
  }

  function detectKindOfFile(filename) {
    const ext = lower(filename).split('.').pop();
    if (ext === 'json') return 'json';
    if (['csv', 'tsv', 'txt', 'text', 'md', 'log'].includes(ext)) return 'table-or-text';
    return 'unknown';
  }

  function build(text, opts = {}) {
    const presets = opts.presets || [];
    const filename = opts.filename || '';
    const kind = detectKindOfFile(filename);
    const body = String(text ?? '').replace(/^\uFEFF/, '');

    let records;
    if (kind === 'table-or-text' && /[\t,;|]/.test(body.split(/\r?\n/)[0] || '')) {
      records = tableToRecords(parseTable(body).rows, presets);
      // 表格解析出空结果时说明第一行不是表头也不是数据行，退回文本解析
      if (!records.length) records = textToRecords(body, presets);
    } else if (kind === 'table-or-text') {
      records = textToRecords(body, presets);
    } else {
      // 没有扩展名或扩展名不认识：先试表格，再试文本
      const rows = parseTable(body).rows;
      records = rows.length && rows[0].length > 1 ? tableToRecords(rows, presets) : [];
      if (!records.length) records = textToRecords(body, presets);
    }

    const merged = dedupeRecords(records);
    const warnings = [];

    // 身份表：先收集全篇出现过的
    const idMap = new Map();
    const addId = (type, value) => {
      const v = normValue(type, value);
      if (!v) return;
      const k = type + ':' + v;
      if (!idMap.has(k)) idMap.set(k, { type, value: v, label: '' });
    };
    for (const r of merged) {
      r.emails.forEach(e => addId('email', e));
      r.phones.forEach(p => addId('phone', p));
    }
    const identities = [...idMap.values()];

    // 关联：全篇只有一个身份时，默认所有站点都归它（这是最常见的用法：一个主邮箱全站注册）
    const single = identities.length === 1 ? identities[0] : null;
    for (const r of merged) {
      const refKeys = new Set();
      r.refs = [];
      const push = (type, value) => {
        const v = normValue(type, value);
        const k = type + ':' + v;
        if (!v || refKeys.has(k)) return;
        refKeys.add(k);
        r.refs.push({ type, value: v });
      };
      for (const e of r.emails) push('email', e);
      for (const p of r.phones) push('phone', p);
      if (!r.refs.length && single) push(single.type, single.value);
    }
    if (single && merged.some(r => !r.emails.length && !r.phones.length)) {
      warnings.push('文件里只有一个身份，未标注身份的站点都关联到了它');
    }
    if (!merged.length) warnings.push('没从文件里认出任何网站，检查一下格式或表头');

    const accounts = merged.map(r => ({
      name: r.name, domain: r.domain, handle: r.handle, category: r.category,
      notes: r.notes, refs: r.refs
    }));

    return {
      identities,
      accounts,
      warnings,
      stats: { identities: identities.length, accounts: accounts.length, linked: accounts.filter(a => a.refs.length).length }
    };
  }

  return { build, parseTable, categorize, domainOf, detectKind, normValue, knownSites, resolvePreset };
});
