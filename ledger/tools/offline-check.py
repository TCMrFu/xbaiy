#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""断网实测：SW 就绪 -> 缓存键校验 -> 切换离线 -> 重载 -> 检查 UI 与图标是否来自缓存。
用法（需先起 http.server 8765 并启动调试浏览器）：
    python tools/offline-check.py
"""
import json
import os
import sys
import time

sys.path.insert(0, os.path.join(os.environ.get("USERPROFILE", ""), ".workbuddy", "skills", "browser-automation-cdp", "scripts"))
from cdp import CDPClient  # noqa: E402

URL = "http://127.0.0.1:8765/index.html"
SHOT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "shot-offline.png")


def ev(c, expr, await_promise=False, timeout=20):
    res = c.send(
        "Runtime.evaluate",
        {"expression": expr, "returnByValue": True, "awaitPromise": await_promise, "userGesture": True},
        timeout=timeout,
    )
    if res.get("exceptionDetails"):
        raise RuntimeError("JS 异常: %s" % json.dumps(res["exceptionDetails"], ensure_ascii=False)[:300])
    return res.get("result", {}).get("value")


def main():
    c = CDPClient()
    c.ensure_page()
    out = {}

    if not c.navigate(URL, timeout=25):
        print(json.dumps({"error": "首次加载超时"}, ensure_ascii=False))
        return 1

    state = ev(c, "navigator.serviceWorker.ready.then(r => r.active && r.active.state)", await_promise=True, timeout=25)
    out["swActiveState"] = state
    out["cacheKeys"] = ev(c, "caches.keys()", await_promise=True)
    # 缓存名随版本变，这里取当前实际存在的那一个，避免写死版本号后测试越跑越假
    out["cachedShell"] = ev(
        c,
        "caches.keys().then(ks => caches.open(ks[0])).then(c => c.keys()).then(ks => ks.map(r => new URL(r.url).pathname))",
        await_promise=True,
    )

    # 记住在线时的页面文本，离线后对比
    out["onlineSummary"] = ev(c, "(function(){var s=JSON.parse(localStorage['ledger.v1']);return s.identities.length+' 个身份 · '+s.accounts.length+' 个网站与 App'})()")

    c.send("Network.enable")
    c.send("Network.emulateNetworkConditions", {
        "offline": True, "latency": 0, "downloadThroughput": 0, "uploadThroughput": 0,
    })
    # 关掉 HTTP 磁盘缓存，让「能打开」只能来自 SW 的 Cache Storage，避免误判
    c.send("Network.setCacheDisabled", {"cacheDisabled": True})
    time.sleep(0.5)
    c.send("Page.reload", {"ignoreCache": False})
    deadline = time.time() + 20
    ready = None
    while time.time() < deadline:
        time.sleep(0.4)
        try:
            ready = ev(c, "document.readyState", timeout=5)
            if ready == "complete":
                break
        except Exception:
            pass
    out["readyState"] = ready
    out["navigatorOnline"] = ev(c, "navigator.onLine")
    out["pageTitle"] = ev(c, "document.title")
    out["offlineSummary"] = ev(c, "(function(){var s=JSON.parse(localStorage['ledger.v1']);return s.identities.length+' 个身份 · '+s.accounts.length+' 个网站与 App'})()")
    out["offlineCards"] = ev(c, "document.querySelectorAll('.wcard').length")
    out["stylesApplied"] = ev(c, "getComputedStyle(document.querySelector('.topbar')).position")
    out["iconStatus"] = ev(c, "fetch('./icon-192.png').then(r => r.status).catch(e => 'ERR:' + e.message)", await_promise=True)
    out["maskableStatus"] = ev(c, "fetch('./icon-maskable-512.png').then(r => r.status).catch(e => 'ERR:' + e.message)", await_promise=True)
    out["bodyHasContent"] = ev(c, "document.body.innerText.trim().length > 0")
    # workerStart > 0 表示请求确实由 Service Worker 接管，排除「靠 HTTP 磁盘缓存蒙混过关」
    out["resourceTiming"] = ev(c, """
      (() => {
        const rs = performance.getEntriesByType('resource').filter(r => /app\\.js|styles\\.css|icon-192/.test(r.name));
        return rs.map(r => ({name: r.name.split('/').pop(), workerStart: Math.round(r.workerStart), transferSize: r.transferSize}));
      })()
    """)

    c.screenshot(SHOT, full_page=False)
    out["shot"] = SHOT

    c.send("Network.emulateNetworkConditions", {
        "offline": False, "latency": 0, "downloadThroughput": -1, "uploadThroughput": -1,
    })
    c.close()
    print(json.dumps(out, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
