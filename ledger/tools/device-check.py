#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
在真机（或任意已开 WebView 调试的设备）上跑端到端断言。

前置：
    adb forward tcp:9333 localabstract:webview_devtools_remote_<pid>
    （socket 名随进程变，用 `adb shell cat /proc/net/unix | grep devtools` 取）

用法：
    python tools/device-check.py            # 布局与交互断言
    python tools/device-check.py --drag     # 再加真手指拖动（Input.dispatchTouchEvent）

和 tools/*.py 那几套的区别：那些跑在桌面调试浏览器里，这套跑在真机的 WebView 上，
所以能验到「手机上一行放不放得下」「原生壳里点域名会不会真的跳出去」这类只在设备上暴露的事。
"""
import json
import sys
import time

sys.path.insert(0, r"C:/Users/Administrator/.workbuddy/skills/browser-automation-cdp/scripts")
from cdp import CDPClient  # noqa: E402

PORT = 9333
fail = 0
notes = []


def check(name, ok, detail=""):
	global fail
	print(("  ok   " if ok else "  FAIL ") + name + (("  -> " + str(detail)) if detail else ""))
	if not ok:
		fail += 1


def main():
	drag = "--drag" in sys.argv
	c = CDPClient(host="127.0.0.1", port=PORT, timeout=20)
	c.ensure_page()
	time.sleep(0.5)

	def v(js):
		return c.evaluate(js).get("value")

	def q(js, wait=0.4):
		c.evaluate(js)
		time.sleep(wait)

	print("设备: " + str(v("navigator.userAgent")))
	print("视口: " + str(v("[innerWidth, innerHeight, devicePixelRatio]")))

	# ---------- 布局：一行放不放得下 ----------
	q("document.querySelector('#btnMenu').click()", 0.3)
	q("document.querySelector('#menu button[data-action=demo]').click()", 0.8)
	q("document.querySelector('.tab[data-tab=sites]').click()", 0.6)

	doc = v("[document.documentElement.scrollWidth, document.documentElement.clientWidth]")
	check("页面没有横向溢出", doc[0] <= doc[1], doc)

	rows = v("""[...document.querySelectorAll('#siteList .site-row')].map(r=>{
      const b=r.getBoundingClientRect();
      return [Math.round(b.left), Math.round(b.right)];
    })""")
	check("站点行都渲染出来了", len(rows) > 0, len(rows))
	bad = [r for r in rows if r[1] > doc[1]]
	check("每行右边界都在视口内", not bad, bad[:3])

	btn_right = v("""[...document.querySelectorAll('#siteList .site-row')].map(r=>{
      const b=[...r.querySelectorAll('.site-actions button')];
      return b.length ? Math.round(b[b.length-1].getBoundingClientRect().right) : -1;
    })""")
	over = [x for x in btn_right if x > doc[1]]
	check("最后一个动作按钮没被切掉", not over, over[:3])
	check("每行三个按钮", set(v("[...document.querySelectorAll('#siteList .site-row')].map(r=>r.querySelectorAll('.site-actions button').length)")) == {3},
	      v("[...document.querySelectorAll('#siteList .site-row')].map(r=>r.querySelectorAll('.site-actions button').length)"))

	# 域名按钮只该有一个 ↗（之前 span 套 button，伪元素画了两次）
	arrows = v("document.querySelectorAll('.site-links .site-domain').length")
	buttons = v("document.querySelectorAll('.site-links button.site-domain').length")
	check("域名只有一层 .site-domain", arrows == buttons, "%s vs %s" % (arrows, buttons))

	# ---------- 触控尺寸 ----------
	sizes = v("""[...document.querySelectorAll('.site-actions button')].slice(0,3).map(b=>{
      const r=b.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)];
    })""")
	check("动作按钮不小于 38×38", all(w >= 38 and h >= 38 for w, h in sizes), sizes)
	tabs = v("""[...document.querySelectorAll('.tab')].map(b=>Math.round(b.getBoundingClientRect().height))""")
	check("页签高度不小于 40", all(h >= 40 for h in tabs), tabs)

	# ---------- 状态栏安全区 ----------
	top = v("Math.round(document.querySelector('.topbar').getBoundingClientRect().top)")
	check("顶栏没被状态栏压住", top >= 0, top)

	# ---------- 搜索 ----------
	q("(()=>{const e=document.querySelector('#siteQ');e.value='taobao';e.dispatchEvent(new Event('input'))})()", 0.5)
	check("搜域名能搜到", v("document.querySelectorAll('#siteList .site-row').length") == 1, v("document.querySelectorAll('#siteList .site-row').length"))
	check("命中高亮", v("document.querySelectorAll('#siteList mark').length") >= 1)
	q("document.querySelector('#siteQClear').click()", 0.5)
	check("清空恢复全部", v("document.querySelectorAll('#siteList .site-row').length") > 1)

	# ---------- 排序与拖拽 ----------
	q("document.querySelector('#siteSort button[data-sort=manual]').click()", 0.5)
	check("能切到自定义排序", "自定义" in v("document.querySelector('#siteSort').innerText"))

	if drag:
		names = "document.querySelectorAll('.site-row').length"
		before = v("""[...document.querySelectorAll('#siteList .site-row')].map(r=>r.querySelector('.site-name').textContent.trim())""")
		box0 = v("""(()=>{const b=document.querySelectorAll('#siteList .site-row')[0].getBoundingClientRect();return [b.left+b.width/2,b.top+b.height/2]})()""")
		box1 = v("""(()=>{const b=document.querySelectorAll('#siteList .site-row')[1].getBoundingClientRect();return [b.left+b.width/2,b.top+b.height*0.85]})()""")
		pt = lambda x, y: [{"x": x, "y": y, "radiusX": 10, "radiusY": 10, "force": 1, "id": 1}]
		c.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": pt(box0[0], box0[1])})
		time.sleep(0.5)  # 过 350ms 长按阈值
		check("长按进入拖拽态", v("document.querySelectorAll('.dragging').length") == 1)
		for k in range(1, 7):
			y = box0[1] + (box1[1] - box0[1]) * k / 6
			c.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": pt(box0[0], y)})
			time.sleep(0.05)
		c.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
		time.sleep(0.7)
		after = v("""[...document.querySelectorAll('#siteList .site-row')].map(r=>r.querySelector('.site-name').textContent.trim())""")
		check("真手指拖动换了位", after[0] == before[1] and after[1] == before[0], " / ".join(after[:2]))
		check("条数没变", len(after) == len(before), "%s -> %s" % (len(before), len(after)))
		check("拖拽样式已清", v("document.querySelectorAll('.dragging').length") == 0)
		check("顺序写进了存储", v("(()=>{const s=JSON.parse(localStorage['ledger.v1']);"
		                    "return s.accounts.filter(a=>a.order!=null).length>0})()") is True)

	# ---------- 域名点击：原生壳里必须交给系统浏览器 ----------
	q("(()=>{const d=document.querySelector('#siteList [data-open]');d.click()})()", 0.6)
	check("弹了打开确认", "打开网站" in v("document.querySelector('#sheetRoot').innerText"))
	check("原生壳提示走系统浏览器", "系统浏览器" in v("document.querySelector('#sheetRoot').innerText"),
	      v("document.querySelector('#sheetRoot').innerText")[:40].replace("\n", " "))
	check("是按钮而不是 target=_blank 链接",
	      v("document.querySelector('#openGo').tagName") == "BUTTON")
	q("(()=>{const b=document.querySelector('#sheetClose')||document.querySelector('#sheetCancel');if(b)b.click()})()", 0.4)

	print()
	print("全部通过" if fail == 0 else "%d 项未通过" % fail)
	for n in notes:
		print("  · " + n)
	return 0 if fail == 0 else 1


if __name__ == "__main__":
	sys.exit(main())
