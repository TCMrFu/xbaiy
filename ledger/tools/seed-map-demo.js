/* ==========================================================================
   测试数据：3 个邮箱身份 + 5 个网站
   用途：验证「隐私模式下，同类身份在关系图里能否被区分」

   用法：打开应用 → F12 → Console → 全选复制下面全部内容 → 粘贴 → 回车
   页面会自动刷新，然后点第三个标签页（关系图）查看。

   清除：在 Console 执行
        localStorage.removeItem('ledger.v1'); location.reload();

   注意：会覆盖当前浏览器里的全部数据，只在测试环境用。
   ========================================================================== */
(() => {
  const KEY = 'ledger.v1';
  const PRESET = {
    'GitHub':    ['github.com',  '开发', '#24292f'],
    '淘宝':      ['taobao.com',  '购物', '#ff5000'],
    '支付宝':    ['alipay.com',  '金融', '#1677ff'],
    '哔哩哔哩':  ['bilibili.com','内容', '#fb7299'],
    '微信':      ['weixin.qq.com','社交', '#07c160']
  };

  let t = 0;
  const tick = x => { x.clock = ++t; x.updatedAt = Date.now(); return x; };

  // 三个邮箱：两个有标签、一个没有（用来测「标签为空时怎么降级」）
  const identities = [
    { id: 'seed-e1', type: 'email', value: 'main@example.com',        label: '主力邮箱', notes: '常用找回', order: 0 },
    { id: 'seed-e2', type: 'email', value: 'work.zhang@company.cn',   label: '工作',     notes: '',        order: 1 },
    { id: 'seed-e3', type: 'email', value: 'throwaway2024@163.com',   label: '',         notes: '',        order: 2 }
  ].map(tick);

  // 5 个网站。GitHub 被三个邮箱共用（最坏情况：三线汇聚一点）
  const links = [
    ['GitHub',   ['seed-e1', 'seed-e2', 'seed-e3'], 'zhang-dev'],
    ['淘宝',     ['seed-e1', 'seed-e2'],            'tb_user'],
    ['支付宝',   ['seed-e1'],                       ''],
    ['哔哩哔哩', ['seed-e2'],                       ''],
    ['微信',     ['seed-e3'],                       'wx_xiaohao']
  ];

  const accounts = links.map(([name, identityIds, handle], k) => {
    const p = PRESET[name] || ['', '其他', '#8e8eff'];
    return tick({
      id: 'seed-a' + k, name, domain: p[0], color: p[2],
      handle, identityIds, category: p[1], notes: '', order: k
    });
  });

  // 残留的墓碑清掉，避免干扰
  localStorage.setItem(KEY, JSON.stringify({
    v: 1, identities, accounts, deleted: {}, clock: t
  }));

  // 强制打开隐私模式（默认就是开的，这里显式保证）
  localStorage.setItem('ledger.mask', '1');

  console.log('[seed] 3 个邮箱 + 5 个网站已写入，共 ' + (3 + 2 + 1 + 1 + 1) + ' 条连线');
  location.reload();
})();
