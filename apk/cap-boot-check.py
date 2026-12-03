#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""验证 Capacitor JS 链路在包内资源上是否成立。

上一版 APK 的返回键没反应，根因是 window.Capacitor.Plugins.App 根本不存在（只装了 Java
侧插件，没加载 registerPlugin 的 JS）。这里逐层断言：capacitor.js 跑了没、registerPlugin
有没有、Plugins 里有没有 App、web 平台下是否按预期不注册监听。
"""
import json
import os
import sys
import time

sys.path.insert(0, os.path.join(os.environ.get("USERPROFILE", ""), ".workbuddy", "skills", "browser-automation-cdp", "scripts"))
from cdp import CDPClient  # noqa: E402

BASE = "http://127.0.0.1:8772"

COLLECTOR = r"""
window.__errs = [];
window.addEventListener('error', e => window.__errs.push({k:'error', m:String(e.message||''), src:(e.filename||'').split('/').pop()}), true);
window.addEventListener('unhandledrejection', e => window.__errs.push({k:'reject', m:String((e.reason&&e.reason.message)||e.reason)}));
const _ce = console.error;
console.error = function(...a){ window.__errs.push({k:'console', m:a.map(String).join(' ').slice(0,200)}); _ce.apply(console,a); };
"""


def ev(c, expr, await_promise=False, timeout=25):
    r = c.send("Runtime.evaluate",
               {"expression": expr, "returnByValue": True, "awaitPromise": await_promise, "userGesture": True},
               timeout=timeout)
    if r.get("exceptionDetails"):
        return {"__error": json.dumps(r["exceptionDetails"], ensure_ascii=False)[:300]}
    return r.get("result", {}).get("value")


def main():
    c = CDPClient()
    c.ensure_page()
    c.send("Page.enable")
    c.send("Runtime.enable")
    c.send("Page.addScriptToEvaluateOnNewDocument", {"source": COLLECTOR})
    c.send("Emulation.setDeviceMetricsOverride",
           {"width": 390, "height": 844, "deviceScaleFactor": 2, "mobile": True})

    if not c.navigate(BASE + "/index.html", timeout=30):
        print("加载超时")
        return 1
    time.sleep(1.5)

    out = {
        "scriptsInDom": ev(c, "[...document.scripts].map(s => s.src.split('/').pop())"),
        "capacitorExists": ev(c, "typeof window.Capacitor"),
        "registerPlugin": ev(c, "typeof window.Capacitor?.registerPlugin"),
        "pluginsKeys": ev(c, "Object.keys(window.Capacitor?.Plugins || {})"),
        "appHandle": ev(c, "typeof window.Capacitor?.Plugins?.App"),
        "appMethods": ev(c, "window.Capacitor?.Plugins?.App ? Object.keys(window.Capacitor.Plugins.App) : []"),
        "addListenerIsFn": ev(c, "typeof window.Capacitor?.Plugins?.App?.addListener"),
        "isNative": ev(c, "window.Capacitor?.isNativePlatform?.()"),
        "pageTitle": ev(c, "document.title"),
        "cardCount": ev(c, "document.querySelectorAll('.wcard').length"),
        "errors": ev(c, "window.__errs"),
    }

    checks = {
        "capacitor.js 已加载并暴露 Capacitor": out["capacitorExists"] == "object",
        "registerPlugin 可用": out["registerPlugin"] == "function",
        "Plugins 里有 App": "App" in (out["pluginsKeys"] or []),
        "App.addListener 是函数": out["addListenerIsFn"] == "function",
        "web 平台判定为 false（不注册返回键）": out["isNative"] is False,
        "页面正常渲染无错误": out["pageTitle"] == "账号簿 · Ledger" and not out["errors"],
    }
    out["checks"] = checks
    out["allPassed"] = all(checks.values())

    c.close()
    print(json.dumps(out, ensure_ascii=False, indent=2))
    return 0 if out["allPassed"] else 1


if __name__ == "__main__":
    sys.exit(main())
