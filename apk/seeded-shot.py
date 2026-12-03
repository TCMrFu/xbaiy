#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""往包内资源里灌示例数据，验证卡片与关系图真的渲染出来（不只是空壳能打开）。"""
import json
import os
import sys
import time

sys.path.insert(0, os.path.join(os.environ.get("USERPROFILE", ""), ".workbuddy", "skills", "browser-automation-cdp", "scripts"))
from cdp import CDPClient  # noqa: E402

BASE = "http://127.0.0.1:8772"
HERE = os.path.dirname(os.path.abspath(__file__))
SEED = open(os.path.join(HERE, "..", "ledger", "tools", "seed-map-demo.js"), encoding="utf-8").read()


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
    c.send("Emulation.setDeviceMetricsOverride",
           {"width": 390, "height": 844, "deviceScaleFactor": 2, "mobile": True})
    c.send("Emulation.setTouchEmulationEnabled", {"enabled": True, "maxTouchPoints": 5})

    if not c.navigate(BASE + "/index.html", timeout=30):
        print("加载超时")
        return 1
    time.sleep(1.0)

    # 注入 seed（脚本末尾会 location.reload，evaluate 可能报上下文销毁，属正常）
    r = c.send("Runtime.evaluate", {"expression": SEED, "userGesture": True}, timeout=20)
    _ = r
    time.sleep(1.8)

    out = {}
    out["afterSeed"] = {
        "identities": ev(c, "document.querySelectorAll('.idcard').length"),
        "cards": ev(c, "document.querySelectorAll('.wcard').length"),
        "summary": ev(c, "document.querySelector('#summary') && document.querySelector('#summary').textContent"),
        "storageKeys": ev(c, "Object.keys(localStorage)"),
    }
    c.screenshot(os.path.join(HERE, "shot-pkg-cards.png"), full_page=True)

    # 切到关系图
    out["tabClick"] = ev(c, """
      (() => {
        const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === '关系图');
        if (!b) return 'tab-not-found';
        b.click();
        return 'clicked';
      })()
    """)
    time.sleep(1.2)

    out["map"] = {
        "visible": ev(c, "(() => { const m = document.querySelector('#map'); if (!m) return false; const r = m.getBoundingClientRect(); return r.width > 0 && r.height > 0; })()"),
        "lines": ev(c, "document.querySelectorAll('#mapLines path, #mapLines line').length"),
        "nodes": ev(c, "document.querySelectorAll('#map .node, #map [data-node]').length"),
        "nodeTexts": ev(c, "[...document.querySelectorAll('#map .node')].map(n => n.textContent.trim()).slice(0,10)"),
        # 窄屏横滑：容器可滚且内部比容器宽
        "scrollBox": ev(c, """
          (() => {
            const s = document.querySelector('.map-scroll');
            if (!s) return null;
            return {scrollWidth: s.scrollWidth, clientWidth: s.clientWidth,
                    overflowX: getComputedStyle(s).overflowX,
                    scrollable: s.scrollWidth > s.clientWidth + 1};
          })()
        """),
        "docOverflow": ev(c, "document.documentElement.scrollWidth > document.documentElement.clientWidth + 1"),
    }
    c.screenshot(os.path.join(HERE, "shot-pkg-map.png"), full_page=False)

    # 滚到最右，确认连线跟着走不掉位（读 SVG 路径是否仍落在节点附近）
    out["afterHScroll"] = ev(c, """
      (() => {
        const s = document.querySelector('.map-scroll');
        if (!s) return null;
        s.scrollLeft = s.scrollWidth;
        const p = document.querySelector('#mapLines path, #mapLines line');
        const box = document.querySelector('#map');
        const pr = p ? p.getBoundingClientRect() : null;
        const br = box.getBoundingClientRect();
        return {scrollLeft: Math.round(s.scrollLeft),
                lineInMapArea: pr ? (pr.left >= br.left - 2) : null};
      })()
    """)
    c.screenshot(os.path.join(HERE, "shot-pkg-map-scrolled.png"), full_page=False)

    c.send("Emulation.clearDeviceMetricsOverride")
    c.close()
    print(json.dumps(out, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
