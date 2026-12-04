// 应用锁：PIN 校验 + 失败递增延迟。用假 localStorage 在 Node 里跑。
const store = new Map();
global.localStorage = {
  getItem: k => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: k => store.delete(k),
};
const Lock = require('../applock.js');

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  PASS ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra === undefined ? '' : ' -> ' + JSON.stringify(extra))); }
}

// 可控时钟
const realNow = Date.now;
let shift = 0;
Date.now = () => realNow() + shift;

(async () => {
  // 1) PIN 长度校验：4 位在 GPU 上不到一秒就爆破完，门槛提到 6 位
  let threw = '';
  try { await Lock.enable('12345'); } catch (e) { threw = e.message; }
  ok('5 位 PIN 被拒绝', threw.includes('6 到 8'), threw);
  threw = '';
  try { await Lock.enable('123'); } catch (e) { threw = e.message; }
  ok('3 位 PIN 被拒绝', threw.includes('6 到 8'), threw);

  await Lock.enable('123456', 0);
  ok('开启后 configured 为真', Lock.configured() === true);
  ok('刚开启无等待', Lock.waitLeft() === 0);

  // 老版本留下的 4 位 PIN 仍能验：verify 只比对哈希，不卡位数，
  // 所以升级后不会把已经开了锁的用户锁在门外。
  const legacy = Lock.getConf();
  ok('配置里存的是哈希不是明文', !!legacy && legacy.hash.length === 64, legacy && Object.keys(legacy));

  // 2) 前 3 次错误不罚
  for (let i = 1; i <= 3; i++) await Lock.verify('000000');
  ok('前 3 次错误不等待', Lock.waitLeft() === 0, Lock.fails());
  ok('失败计数为 3', Lock.fails().n === 3, Lock.fails());

  // 3) 第 4 次错误罚 5 秒
  await Lock.verify('000000');
  const w4 = Lock.waitLeft();
  ok('第 4 次错误罚约 5 秒', w4 > 4000 && w4 <= 5000, w4);

  // 4) 等待期内即使 PIN 正确也拒绝，且不累计
  const nBefore = Lock.fails().n;
  ok('等待期内正确 PIN 也返回 false', (await Lock.verify('123456')) === false);
  ok('等待期内不累计失败次数', Lock.fails().n === nBefore, Lock.fails());

  // 5) 等待期过了可以正常解锁
  shift += 6000;
  ok('等待期结束后可解锁', (await Lock.verify('123456')) === true);
  ok('解锁后失败计数清零', Lock.fails().n === 0, Lock.fails());

  // 6) 递增：每次都等过惩罚再错，第 6 次应明显更长
  for (let i = 0; i < 5; i++) { await Lock.verify('000000'); shift += Lock.waitLeft(); }
  await Lock.verify('000000');
  const w6 = Lock.waitLeft();
  ok('第 6 次错误罚约 20 秒', w6 > 14000 && w6 <= 20000, { w6, n: Lock.fails().n });

  // 7) 上限 5 分钟
  shift += 400000;
  for (let i = 0; i < 20; i++) await Lock.verify('000000');
  const wMax = Lock.waitLeft();
  ok('连续失败封顶 5 分钟', wMax > 0 && wMax <= 300000, wMax);

  // 8) 重启（新模块实例读同一 localStorage）后等待期仍在
  delete require.cache[require.resolve('../applock.js')];
  const Lock2 = require('../applock.js');
  ok('重启后仍处于等待期', Lock2.waitLeft() > 0, Lock2.waitLeft());

  // 9) disable 清掉两把键
  shift += 400000;
  Lock2.disable();
  ok('关闭应用锁后状态清空', Lock2.configured() === false && Lock2.waitLeft() === 0);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
