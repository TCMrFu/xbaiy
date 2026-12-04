#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
真手势拖动测试：用系统级输入（adb shell input motionevent）在真机上按住行、停住、再拖走。

为什么不走 CDP 的 Input.dispatchTouchEvent：这台设备的 WebView（Chrome 87）调试桥只
放行鼠标注入，触摸事件发进去页面收不到（已实测：鼠标 pointerdown 能收到，touchstart 收不到）。
系统级注入才是真手指路径——事件由 Android 输入系统分发，和用户手指按下去完全一样。

坐标换算不能靠「屏幕高 - 视口高」估算：软键盘弹出时视口会从 801 缩到 468，
算出来的落点直接跑到屏幕外。这里改成用 uiautomator dump 取 WebView 的真实 bounds。

用法（需先 adb forward tcp:9333 ...）：
    python tools/device-drag.py
"""
import re
import subprocess
import sys
import time

sys.path.insert(0, r"C:/Users/Administrator/.workbuddy/skills/browser-automation-cdp/scripts")
from cdp import CDPClient  # noqa: E402

ADB = r"D:/wbd输出存储/2026-12-02-17-31-57/apk/toolchain/android-sdk/platform-tools/adb.exe"
fail = 0


def check(name, ok, detail=""):
	global fail
	print(("  ok   " if ok else "  FAIL ") + name + (("  -> " + str(detail)) if detail else ""))
	if not ok:
		fail += 1


def sh(*args, capture=False):
	# 设备输出里有 GBK 解不掉的中文，统一按 utf-8 覆盖并放宽错误
	kw = {}
	if capture:
		kw = dict(capture_output=True, encoding="utf-8", errors="replace")
	else:
		kw = dict(stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
	return subprocess.run([ADB] + list(args), check=False, **kw)


def webview_top():
	"""WebView 在屏幕上的顶部像素偏移"""
	sh("shell", "uiautomator", "dump", "/sdcard/ui-drag.xml")
	out = sh("shell", "cat", "/sdcard/ui-drag.xml", capture=True).stdout or ""
	m = re.search(r'class="android\.webkit\.WebView"[^>]*bounds="\[(\d+),(\d+)\]', out)
	return int(m.group(2)) if m else 104


def keyboard_shown():
	out = sh("shell", "dumpsys", "input_method", capture=True).stdout or ""
	return "mInputShown=true" in out or "isInputViewShown=true" in out


def main():
	c = CDPClient(host="127.0.0.1", port=9333, timeout=20)
	c.ensure_page()

	def v(js):
		return c.evaluate(js).get("value")

	def q(js, wait=0.4):
		c.evaluate(js)
		time.sleep(wait)

	# 软键盘会把视口压掉一半，落点全算错；先收起来
	if keyboard_shown():
		sh("shell", "input", "keyevent", "111")
		time.sleep(1)

	scale = v("window.devicePixelRatio")
	top_px = webview_top()
	inner_h = v("window.innerHeight")
	print("dpr=%s WebView 顶部=%dpx 视口高=%s (=%.1fpx)" % (scale, top_px, inner_h, inner_h * scale))

	def to_screen(css_x, css_y):
		return int(round(css_x * scale)), int(round(top_px + css_y * scale))

	def visible(css_y):
		return top_px + css_y * scale < 2252 - 30

	q("document.querySelector('#btnMenu').click()", 0.3)
	q("document.querySelector('#menu button[data-action=demo]').click()", 0.7)
	q("document.querySelector('.tab[data-tab=sites]').click()", 0.5)
	q("document.querySelector('#siteSort button[data-sort=manual]').click()", 0.5)
	q("window.scrollTo(0,0)", 0.35)

	names = "document.querySelectorAll('#siteList .site-row')"
	before = v("[...%s].map(r=>r.querySelector('.site-name').textContent.trim())" % names)
	check("起点有多个站点", len(before) >= 3, " / ".join(before))

	# 挑一行、和一个在屏幕内的落点
	rows = v("""[...document.querySelectorAll('#siteList .site-row')].slice(0,4).map(r=>{
      const b=r.getBoundingClientRect(); return [b.left+b.width/2, b.top+b.height/2];
    })""")
	pick = None
	for i in range(len(rows)):
		for j in range(len(rows) - 1, i, -1):
			if visible(rows[i][1]) and visible(rows[j][1]):
				pick = (i, j)
				break
		if pick:
			break
	check("屏幕内能取到两行做拖拽", pick is not None, rows)
	if not pick:
		return 1
	i0, i1 = pick
	x, y = to_screen(rows[i0][0], rows[i0][1])
	_, y2 = to_screen(rows[i1][0], rows[i1][1])
	print("按下 (%d,%d) 拖到 y=%d（第 %d 行 → 第 %d 行）" % (x, y, y2, i0, i1))

	# 1) 按下停住 600ms —— 过 350ms 长按阈值
	sh("shell", "input", "motionevent", "DOWN", str(x), str(y))
	time.sleep(0.6)
	check("按住不动 600ms 进入拖拽态（真手势）",
	      v("document.querySelectorAll('.dragging').length") == 1)

	# 2) 分步拖走
	steps = 6
	for k in range(1, steps + 1):
		yy = y + int((y2 - y) * k / steps)
		sh("shell", "input", "motionevent", "MOVE", str(x), str(yy))
		time.sleep(0.09)
	moved = v("[...%s].map(r=>r.querySelector('.site-name').textContent.trim())" % names)
	check("拖动过程中顺序实时变化", moved != before, " / ".join(moved))

	# 3) 松手
	sh("shell", "input", "motionevent", "UP", str(x), str(y2))
	time.sleep(0.8)

	after = v("[...%s].map(r=>r.querySelector('.site-name').textContent.trim())" % names)
	check("松手后位置被保留", after == moved, " / ".join(after))
	check("条数没变、没丢没重", sorted(after) == sorted(before), "%s vs %s" % (len(after), len(before)))
	check("拖拽样式已清", v("document.querySelectorAll('.dragging').length") == 0)
	check("没有残留 dnd-lock", v("document.body.classList.contains('dnd-lock')") is False)
	check("顺序已写进存储", v("(()=>{const s=JSON.parse(localStorage['ledger.v1']);"
	                     "return s.accounts.filter(a=>a.order!=null).length>0})()") is True)

	# 4) 短促滑动不该被当成拖拽
	q("window.scrollTo(0,0)", 0.35)
	cur = v("[...%s].map(r=>r.querySelector('.site-name').textContent.trim())" % names)
	bx = v("(()=>{const b=document.querySelectorAll('#siteList .site-row')[0].getBoundingClientRect();return [b.left+b.width/2,b.top+b.height/2]})()")
	sx, sy = to_screen(bx[0], bx[1])
	sh("shell", "input", "motionevent", "DOWN", str(sx), str(sy))
	time.sleep(0.08)  # 远不到长按阈值
	sh("shell", "input", "motionevent", "MOVE", str(sx), str(sy + 90))
	time.sleep(0.08)
	sh("shell", "input", "motionevent", "UP", str(sx), str(sy + 90))
	time.sleep(0.6)
	check("立刻滑动不会改顺序",
	      v("[...%s].map(r=>r.querySelector('.site-name').textContent.trim())" % names) == cur)

	print()
	print("全部通过" if fail == 0 else "%d 项未通过" % fail)
	return 0 if fail == 0 else 1


if __name__ == "__main__":
	sys.exit(main())
