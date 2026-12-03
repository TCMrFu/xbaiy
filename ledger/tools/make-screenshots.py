#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""生成 manifest.screenshots 用的安装横幅。

分两步：先抓真实界面（按内容高度裁切，存 tools/raw-*.png），再把这个截图当素材
排进 tools/install-banner.html 的构图里，输出 1280×720 与 720×1280 两张成品。

页面本身内容比视口短，直接截满视口会留大片空白，所以 raws 是按内容裁的；
成品是构图，尺寸固定与 manifest 声明一致。

用法（需先起 http.server 8768 并启动调试浏览器）：
    python tools/make-screenshots.py
"""
import base64
import os
import sys
import time

sys.path.insert(0, os.path.join(os.environ.get("USERPROFILE", ""), ".workbuddy", "skills", "browser-automation-cdp", "scripts"))
from cdp import CDPClient  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
APP = "http://127.0.0.1:8768/index.html"
BANNER = "http://127.0.0.1:8768/tools/install-banner.html"

# 抓界面：(key, raw 文件, 视口宽, 视口高, 标签页)
RAWS = [
    ("wide", "raw-wide.png", 1280, 720, "map"),
    ("narrow", "raw-narrow.png", 720, 1280, "wallet"),
]
# 出横幅：(成品, 宽, 高, 用哪份 raw)
BANNERS = [
    ("screenshot-wide.png", 1280, 720, "wide"),
    ("screenshot-narrow.png", 720, 1280, "narrow"),
]

APP_BOX = "(() => { const r = document.querySelector('.app').getBoundingClientRect(); return [Math.round(r.x), Math.round(r.width)]; })()"

# 内容底边：只量可见的 .view（.app 本身是 100vh，量它会量到整屏）
CONTENT_BOTTOM = """
(() => {
  const view = document.querySelector('.view.active');
  if (!view) return 320;
  let bottom = 0;
  for (const el of view.querySelectorAll('*')) {
    if (getComputedStyle(el).position === 'fixed') continue;
    const r = el.getBoundingClientRect();
    if (r.height > 0 && r.bottom > bottom) bottom = r.bottom;
  }
  if (!bottom) bottom = view.getBoundingClientRect().bottom;
  return Math.ceil(Math.min(bottom + 24, innerHeight));
})()
"""


def save_raw(c, path, w, h):
    box = c.send("Runtime.evaluate", {"expression": CONTENT_BOTTOM, "returnByValue": True})["result"]["value"]
    res = c.send("Page.captureScreenshot", {
        "format": "png",
        "clip": {"x": 0, "y": 0, "width": w, "height": box, "scale": 1},
        "captureBeyondViewport": False,
    })
    with open(path, "wb") as f:
        f.write(base64.b64decode(res["data"]))
    return w, box


def save_banner(c, path, w, h):
    res = c.send("Page.captureScreenshot", {
        "format": "png",
        "clip": {"x": 0, "y": 0, "width": w, "height": h, "scale": 1},
    })
    with open(path, "wb") as f:
        f.write(base64.b64decode(res["data"]))


def main():
    c = CDPClient()
    c.ensure_page()
    c.send("Emulation.setDeviceMetricsOverride", {"width": 1280, "height": 720, "deviceScaleFactor": 1, "mobile": False})
    if not c.navigate(APP, timeout=30):
        print("首次加载失败")
        return 1

    # 演示数据：复用测试脚本，去掉其中的 location.reload；再关掉打码，画面才有内容
    seed = open(os.path.join(ROOT, "tools", "seed-map-demo.js"), encoding="utf-8").read().replace("location.reload();", "")
    c.send("Runtime.evaluate", {"expression": seed, "returnByValue": True})
    c.send("Runtime.evaluate", {
        "expression": "localStorage.removeItem('ledger.theme');localStorage.setItem('ledger.mask','0');1",
        "returnByValue": True,
    })

    boxes = {}
    for key, name, w, h, tab in RAWS:
        c.send("Emulation.setDeviceMetricsOverride", {"width": w, "height": h, "deviceScaleFactor": 1, "mobile": w < h})
        c.send("Page.navigate", {"url": APP + "?" + name})
        time.sleep(1.8)
        c.send("Runtime.evaluate", {
            "expression": "document.querySelector('.tab[data-tab=\"%s\"]').click()" % tab,
            "returnByValue": True,
        })
        time.sleep(0.5)
        rw, rh = save_raw(c, os.path.join(ROOT, "tools", name), w, h)
        ax, aw = c.send("Runtime.evaluate", {"expression": APP_BOX, "returnByValue": True})["result"]["value"]
        boxes[key] = (ax, 0, aw, rh)
        print("raw     %s  %dx%d  box=%s" % (name, rw, rh, boxes[key]))

    for name, w, h, key in BANNERS:
        bx, by, bw, bh = boxes[key]
        c.send("Emulation.setDeviceMetricsOverride", {"width": w, "height": h, "deviceScaleFactor": 1, "mobile": w < h})
        c.send("Page.navigate", {"url": "%s?size=%s&x=%d&y=%d&w=%d&h=%d" % (BANNER, key, bx, by, bw, bh)})
        time.sleep(1.2)
        c.send("Runtime.evaluate", {"expression": "document.fonts.ready.then(() => 1)", "awaitPromise": True, "returnByValue": True})
        save_banner(c, os.path.join(ROOT, name), w, h)
        print("banner  %s  %dx%d" % (name, w, h))

    c.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
