#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""应用锁失败递增延迟的界面级验证（跑在从 APK 解出来的资源上）。

验证点：前 3 次错误不罚、第 4 次起按 5s 翻倍、等待期内正确 PIN 也进不去、
刷新页面绕不过等待期、等待结束能正常解锁。
"""
import json
import os
import sys
import time

sys.path.insert(0, os.path.join(os.environ.get("USERPROFILE", ""), ".workbuddy",
                                "skills", "browser-automation-cdp", "scripts"))
from cdp import CDPClient  # noqa: E402

BASE = "http://127.0.0.1:8772"


def ev(c, expr, await_promise=False):
    r = c.send("Runtime.evaluate",
               {"expression": expr, "returnByValue": True, "awaitPromise": await_promise,
                "userGesture": True})
    if r.get("exceptionDetails"):
        return {"__error": json.dumps(r["exceptionDetails"], ensure_ascii=False)[:300]}
    return r.get("result", {}).get("value")


def lock_state(c):
    return ev(c, """
      ({
        locked: !!(document.querySelector('#lockRoot') || {}).firstChild,
        err: (document.querySelector('#pinErr') || {}).textContent || '',
        wait: (window.AppLock && AppLock.waitLeft()) || 0,
        fails: (window.AppLock && AppLock.fails && AppLock.fails().n) || 0,
        cards: document.querySelectorAll('.wcard').length,
      })
    """)


def enter(c, pin):
    """填 PIN 并点解锁，返回是否点到了按钮"""
    r = ev(c, """
      (() => {
        const i = document.querySelector('#pinInput');
        const b = document.querySelector('#pinGo');
        if (!i || !b) return false;
        i.value = %s;
        b.click();
        return true;
      })()
    """ % json.dumps(pin))
    time.sleep(0.8)
    return r


def main():
    c = CDPClient()
    c.ensure_page()
    c.send("Page.enable")
    c.send("Runtime.enable")
    c.send("Emulation.setDeviceMetricsOverride",
           {"width": 390, "height": 844, "deviceScaleFactor": 2, "mobile": True})

    if not c.navigate(BASE + "/index.html", timeout=30):
        print("加载超时")
        return 1
    time.sleep(1.2)

    # 干净开局
    ev(c, "localStorage.clear(); location.reload();")
    time.sleep(1.8)

    out = {"steps": [], "checks": {}}

    # 开启应用锁，然后重载进锁屏
    r = ev(c, "AppLock.enable('1234', 0).then(() => { location.reload(); return 'ok'; })", await_promise=True)
    out["enable"] = r
    time.sleep(2.0)
    out["after_enable"] = lock_state(c)

    # 前三次错误：只报 PIN 错误，不产生等待
    for i in range(3):
        enter(c, "0000")
        s = lock_state(c)
        out["steps"].append({"round": i + 1, "err": s["err"], "wait": s["wait"], "fails": s["fails"]})

    # 第四次错误：进入等待
    enter(c, "0000")
    s4 = lock_state(c)
    out["step4"] = s4

    # 等待期内用正确 PIN 也进不去
    enter(c, "1234")
    s5 = lock_state(c)
    out["step5_correct_during_wait"] = s5

    # 刷新页面：等待期必须还在（证明不是靠内存变量撑着）
    ev(c, "location.reload();")
    time.sleep(2.0)
    out["after_reload"] = lock_state(c)

    # 等过惩罚期再输正确 PIN
    wait = (out["after_reload"]["wait"] or 0) / 1000.0
    time.sleep(min(wait + 2.5, 12))
    enter(c, "1234")
    out["after_unlock"] = lock_state(c)

    ch = out["checks"]
    ch["开启后进入锁屏"] = out["after_enable"]["locked"] is True
    ch["前三次只提示 PIN 错误、不罚等"] = (
        len(out["steps"]) == 3
        and all("PIN 错误" in s["err"] and "请等待" not in s["err"] and s["wait"] == 0 for s in out["steps"])
    )
    ch["第 4 次起提示等待秒数"] = "请等待" in (s4 := out["step4"])["err"] and s4["wait"] > 0
    ch["等待期内正确 PIN 被拒绝"] = out["step5_correct_during_wait"]["locked"] is True
    ch["刷新后等待期仍在"] = out["after_reload"]["wait"] > 0
    ch["等待结束可解锁"] = out["after_unlock"]["locked"] is False
    ch["解锁后无残留错误"] = out["after_unlock"]["err"] == ""

    out["allPassed"] = all(ch.values())
    print(json.dumps(out, ensure_ascii=False, indent=2))
    return 0 if out["allPassed"] else 1


if __name__ == "__main__":
    sys.exit(main())
