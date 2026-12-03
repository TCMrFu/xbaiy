#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Android 返回键逐层回退的行为测试。

没有真机，就在文档执行前注入一个 mock 的 window.Capacitor.Plugins.App，
把 addListener 收到的回调存下来，手动触发，观测各层级是否按预期退让。
mock 必须在 app.js 执行之前就位，否则应用检测不到插件、根本不注册监听。
"""
import json
import os
import sys
import time

sys.path.insert(0, os.path.join(os.environ.get("USERPROFILE", ""), ".workbuddy", "skills", "browser-automation-cdp", "scripts"))
from cdp import CDPClient  # noqa: E402

BASE = "http://127.0.0.1:8772"
HERE = os.path.dirname(os.path.abspath(__file__))
SEED = open(os.path.join(HERE, "..", "ledger", "tools", "seed-map-demo.js"), encoding="utf-8").read()

MOCK = r"""
// 页面现在会真的加载 capacitor.js，它按 window.androidBridge 判定平台、并会覆盖
// Capacitor.isNativePlatform。所以先造一个假的 androidBridge 让它认定是 android，
// 再把 Plugins.App 用 setter 截住，避免被后加载的 registerPlugin 覆盖成 web 实现。
window.androidBridge = { postMessage: () => {} };
window.__back = { calls: [], registered: false, events: [] };
window.__fakeApp = {
  addListener: (ev, cb) => {
    window.__back.registered = true;
    window.__back.events.push(ev);
    if (ev === 'backButton') window.__back.cb = cb;
    return { remove: () => {} };
  },
  exitApp: () => window.__back.calls.push('exitApp'),
  minimizeApp: () => window.__back.calls.push('minimizeApp'),
};
window.Capacitor = { Plugins: {} };
Object.defineProperty(window.Capacitor.Plugins, 'App', {
  configurable: true,
  get: () => window.__fakeApp,
  set: () => {},
});
"""


def ev(c, expr, await_promise=False, timeout=25):
    r = c.send("Runtime.evaluate",
               {"expression": expr, "returnByValue": True, "awaitPromise": await_promise, "userGesture": True},
               timeout=timeout)
    if r.get("exceptionDetails"):
        return {"__error": json.dumps(r["exceptionDetails"], ensure_ascii=False)[:300]}
    return r.get("result", {}).get("value")


def press(c):
    """触发一次返回键，返回最后一次调用记录的 native 动作"""
    return ev(c, """
      (() => {
        const before = window.__back.calls.length;
        window.__back.cb();
        const last = window.__back.calls.slice(before);
        return last[0] || 'handled-in-js';
      })()
    """)


def state(c):
    return ev(c, """
      ({
        tab: (document.querySelector('.tab.active') || {}).dataset?.tab || null,
        sheetOpen: !!(document.querySelector('#sheetRoot') || {}).firstChild,
        menuOpen: document.querySelector('#menu') ? !document.querySelector('#menu').hidden : null,
        focus: (() => { const n = document.querySelector('.map-node.focus'); return n ? n.dataset.focus : null; })(),
        lockOpen: !!(document.querySelector('#lockRoot') || {}).firstChild,
      })
    """)


def main():
    c = CDPClient()
    c.ensure_page()
    c.send("Page.enable")
    c.send("Runtime.enable")
    c.send("Page.addScriptToEvaluateOnNewDocument", {"source": MOCK})
    c.send("Emulation.setDeviceMetricsOverride",
           {"width": 390, "height": 844, "deviceScaleFactor": 2, "mobile": True})

    if not c.navigate(BASE + "/index.html", timeout=30):
        print("加载超时")
        return 1
    time.sleep(1.2)

    # 上一次运行可能把 ledger.lock 留在 profile 里，导致开局就是锁屏，所有用例都会走进最小化分支。
    # 清空存储重载一次，保证从「无锁、无数据」的干净状态开始。
    ev(c, "localStorage.clear(); location.reload();")
    time.sleep(1.8)

    out = {}

    # 0) 监听是否真的注册上了
    out["registered"] = ev(c, "window.__back.registered")
    out["events"] = ev(c, "window.__back.events")
    if not out["registered"]:
        out["verdict"] = "FAIL: app.js 没有注册 backButton 监听（Capacitor 检测失败）"
        print(json.dumps(out, ensure_ascii=False, indent=2))
        return 1

    # 灌数据
    c.send("Runtime.evaluate", {"expression": SEED, "userGesture": True}, timeout=20)
    time.sleep(1.6)

    # 1) 非首页 tab：返回应回到 wallet，不退出
    ev(c, "document.querySelector('.tab[data-tab=\"map\"]').click()")
    time.sleep(0.5)
    out["case1_before"] = state(c)
    out["case1_press"] = press(c)
    out["case1_after"] = state(c)

    # 2) 关系图聚焦：返回先清焦点，仍停在 map
    ev(c, "document.querySelector('.tab[data-tab=\"map\"]').click()")
    time.sleep(0.4)
    ev(c, "document.querySelector('.map-node[data-focus]').click()")
    time.sleep(0.4)
    out["case2_before"] = state(c)
    out["case2_press"] = press(c)
    out["case2_after"] = state(c)

    # 3) 菜单展开：返回先关菜单
    ev(c, "document.querySelector('#btnMenu').click()")
    time.sleep(0.3)
    out["case3_before"] = state(c)
    out["case3_press"] = press(c)
    out["case3_after"] = state(c)

    # 4) 弹层：返回先关弹层
    ev(c, """
      document.querySelector('#btnMenu').click();
      const b = [...document.querySelectorAll('#menu [data-action]')].find(x => x.dataset.action === 'about');
      b.click();
    """)
    time.sleep(0.5)
    out["case4_before"] = state(c)
    out["case4_press"] = press(c)
    out["case4_after"] = state(c)

    # 5) 从子页面连按两次：第一次回首页，第二次才退出
    out["case5_before"] = state(c)
    out["case5_press1"] = press(c)
    out["case5_mid"] = state(c)
    out["case5_press2"] = press(c)
    out["case5_after"] = state(c)

    # 6) 锁屏上返回：最小化，不退出、不解除锁
    ev(c, "localStorage.setItem('ledger.lock', JSON.stringify({salt:'00',hash:'00',delay:0})); location.reload();")
    time.sleep(2.0)
    out["case6_before"] = state(c)
    out["case6_press"] = press(c)
    out["case6_after"] = state(c)

    # 结论
    checks = {
        "注册 backButton 监听": out["registered"] is True,
        "非首页 tab 退回到 wallet": out["case1_after"]["tab"] == "wallet" and out["case1_press"] == "handled-in-js",
        "关系图聚焦先被清除且不退出": out["case2_after"]["focus"] is None and out["case2_press"] == "handled-in-js",
        "菜单展开时先关菜单": out["case3_after"]["menuOpen"] is False and out["case3_press"] == "handled-in-js",
        "弹层展开时先关弹层": out["case4_after"]["sheetOpen"] is False and out["case4_press"] == "handled-in-js",
        "子页面连按两次才退出": (
            out["case5_press1"] == "handled-in-js"
            and out["case5_mid"]["tab"] == "wallet"
            and out["case5_press2"] == "exitApp"
            and out["case5_after"]["tab"] == "wallet"
        ),
        "锁屏时最小化而非退出": out["case6_press"] == "minimizeApp" and out["case6_after"]["lockOpen"] is True,
    }
    out["checks"] = checks
    out["allPassed"] = all(checks.values())

    c.close()
    print(json.dumps(out, ensure_ascii=False, indent=2))
    return 0 if out["allPassed"] else 1


if __name__ == "__main__":
    sys.exit(main())
