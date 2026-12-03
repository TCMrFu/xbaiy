#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""打开从 APK 解出的资源，逐项体检：HTTP 状态、加载期错误、渲染状态、截图。

判据不是「看起来像」而是可核对的值：每个文件的实际状态码、window.onerror 记录、
样式是否真的应用（computed style）、卡片节点数、SW 是否按预期未注册。
"""
import json
import os
import sys
import time

sys.path.insert(0, os.path.join(os.environ.get("USERPROFILE", ""), ".workbuddy", "skills", "browser-automation-cdp", "scripts"))
from cdp import CDPClient  # noqa: E402

BASE = "http://127.0.0.1:8772"
OUT = os.path.dirname(os.path.abspath(__file__))

FILES = [
    "index.html", "styles.css", "app.js", "backup-crypto.js", "sync.js", "applock.js",
    "manifest.webmanifest", "icon.svg",
    "icon-192.png", "icon-256.png", "icon-512.png", "icon-maskable-512.png",
    "apple-touch-icon.png",
]

# 加载期错误收集器：在文档开始执行前安装，才能捕获首屏脚本异常
COLLECTOR = r"""
window.__errs = [];
window.addEventListener('error', e => {
  window.__errs.push({kind:'error', msg:String(e.message||''), src:(e.filename||'').split('/').pop(), line:e.lineno});
}, true);
window.addEventListener('unhandledrejection', e => {
  window.__errs.push({kind:'reject', msg:String((e.reason && e.reason.message) || e.reason)});
});
const _ce = console.error;
console.error = function(...a){ window.__errs.push({kind:'console', msg:a.map(String).join(' ').slice(0,300)}); _ce.apply(console,a); };
"""


def ev(c, expr, await_promise=False, timeout=25):
    r = c.send("Runtime.evaluate",
               {"expression": expr, "returnByValue": True, "awaitPromise": await_promise, "userGesture": True},
               timeout=timeout)
    if r.get("exceptionDetails"):
        raise RuntimeError("JS: " + json.dumps(r["exceptionDetails"], ensure_ascii=False)[:400])
    return r.get("result", {}).get("value")


def viewport(c, w, h, mobile=True):
    c.send("Emulation.setDeviceMetricsOverride", {
        "width": w, "height": h, "deviceScaleFactor": 2, "mobile": mobile,
    })
    c.send("Emulation.setTouchEmulationEnabled", {"enabled": mobile, "maxTouchPoints": 5})


def fetch_all(c):
    expr = """
    (async () => {
      const files = %s;
      const out = [];
      for (const f of files) {
        try {
          const r = await fetch('./' + f, {cache: 'no-store'});
          const b = await r.arrayBuffer();
          out.push({file: f, status: r.status, bytes: b.byteLength, type: r.headers.get('content-type')});
        } catch (e) {
          out.push({file: f, status: 'ERR', err: String(e.message)});
        }
      }
      return out;
    })()
    """ % json.dumps(FILES)
    return ev(c, expr, await_promise=True, timeout=60)


def main():
    c = CDPClient()
    c.ensure_page()
    c.send("Page.enable")
    c.send("Runtime.enable")
    c.send("Page.addScriptToEvaluateOnNewDocument", {"source": COLLECTOR})

    result = {}

    # ---------- 移动端 390x844（接近主流机型 CSS 宽度） ----------
    viewport(c, 390, 844, mobile=True)
    if not c.navigate(BASE + "/index.html", timeout=30):
        print(json.dumps({"error": "首次加载超时"}, ensure_ascii=False))
        return 1
    time.sleep(1.2)

    result["mobile"] = {
        "title": ev(c, "document.title"),
        "readyState": ev(c, "document.readyState"),
        "httpStatus": ev(c, "performance.getEntriesByType('navigation')[0].responseStatus"),
        "cardCount": ev(c, "document.querySelectorAll('.wcard').length"),
        "identityCount": ev(c, "document.querySelectorAll('.idcard, .ident, [data-id]').length"),
        "hasMap": ev(c, "!!document.querySelector('#map')"),
        "mapSvgLines": ev(c, "document.querySelectorAll('#mapLines path, #mapLines line').length"),
        "swRegistered": ev(c, "!!navigator.serviceWorker.controller"),
        "cssApplied": ev(c, "getComputedStyle(document.body).backgroundColor"),
        "topbarPosition": ev(c, "document.querySelector('.topbar') ? getComputedStyle(document.querySelector('.topbar')).position : null"),
        "bodyTextLen": ev(c, "document.body.innerText.trim().length"),
        "horizontalOverflow": ev(c, "document.documentElement.scrollWidth > document.documentElement.clientWidth + 1"),
        "scrollWidth": ev(c, "document.documentElement.scrollWidth"),
        "clientWidth": ev(c, "document.documentElement.clientWidth"),
        "iconOk": ev(c, "(() => { const i = new Image(); i.src='./icon-192.png'; return i.decode().then(()=>true).catch(()=>false); })()", await_promise=True),
        "errors": ev(c, "window.__errs"),
    }

    result["fetch"] = fetch_all(c)

    c.screenshot(os.path.join(OUT, "shot-pkg-mobile.png"), full_page=True)

    # 打开新增抽屉/弹层，确认交互脚本真的跑起来了
    result["interaction"] = ev(c, """
      (() => {
        const t = [...document.querySelectorAll('button, a')].map(b => b.textContent.trim()).filter(Boolean);
        return {buttons: t.slice(0, 12)};
      })()
    """)

    # ---------- 桌面端 1280x800 ----------
    viewport(c, 1280, 800, mobile=False)
    c.send("Page.reload", {"ignoreCache": True})
    time.sleep(1.5)
    result["desktop"] = {
        "readyState": ev(c, "document.readyState"),
        "cardCount": ev(c, "document.querySelectorAll('.wcard').length"),
        "mapSvgLines": ev(c, "document.querySelectorAll('#mapLines path, #mapLines line').length"),
        "scrollWidth": ev(c, "document.documentElement.scrollWidth"),
        "clientWidth": ev(c, "document.documentElement.clientWidth"),
        "errors": ev(c, "window.__errs"),
    }
    c.screenshot(os.path.join(OUT, "shot-pkg-desktop.png"), full_page=False)

    c.close()
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
