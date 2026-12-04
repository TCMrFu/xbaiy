#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
验证拖拽排序在鼠标与触摸下都工作。

这条专门覆盖一个只有真机才暴露的老问题：原来只挂 HTML5 的 dragstart/drop，
触摸屏上 dragstart 根本不触发，手机里一根手指拖不动列表（桌面端正常，所以一直没暴露）。
现在是自制的指针拖拽：鼠标移动 5px 起拖，触摸长按 350ms 起拖。两条路径都跑真事件。

触摸那段用页面内合成的 TouchEvent：这台调试浏览器上 Input.dispatchTouchEvent 会挂死，
而 Input.setEmitTouchEventsForMouse 又会让 dispatchMouseEvent 超时（试过，都不可用）。
合成事件验的是我们自己的手势判定逻辑（长按阈值、滑动取消、落位、写盘），
真机上浏览器把同样的 touch 事件送进来，所以逻辑等价；差别只在「浏览器是否真的滚动了列表」，
那一条只能在真机上肉眼确认。

用法：python tools/drag-check.py       （需本地服务在 :8772、调试浏览器在 :9222）
"""
import os
import sys
import tempfile
import time

sys.path.insert(0, r"C:/Users/Administrator/.workbuddy/skills/browser-automation-cdp/scripts")
from cdp import CDPClient  # noqa: E402

BASE = "http://127.0.0.1:8772"
CSV = """网站,邮箱,分类
淘宝,zhang@qq.com,购物
京东,zhang@qq.com,购物
GitHub,zhang@qq.com,开发
Notion,li@qq.com,效率
"""

# 按显示顺序取站点名（含分类标签，够用来比对次序）
NAMES = ("[...document.querySelectorAll('#siteList .site-row')]"
         ".map(r=>r.querySelector('.site-name').textContent.trim())")

TOUCH_HELPER = """
window.__t = (type, el, x, y) => {
  const t = new Touch({identifier: 1, target: el, clientX: x, clientY: y,
                       pageX: x, pageY: y, radiusX: 6, radiusY: 6, force: 1});
  const empty = type === 'touchend';
  el.dispatchEvent(new TouchEvent(type, {
    touches: empty ? [] : [t], targetTouches: empty ? [] : [t],
    changedTouches: [t], bubbles: true, cancelable: true,
  }));
};
"""

fail = 0


def check(name, ok, detail=""):
	global fail
	print(("  ok   " if ok else "  FAIL ") + name + (("  -> " + str(detail)) if detail else ""))
	if not ok:
		fail += 1


def main():
	c = CDPClient()
	c.ensure_page()
	# 上一轮脚本可能在同一个 target 上留下了触摸模拟，开着它会吞掉鼠标按下
	c.send("Emulation.setTouchEmulationEnabled", {"enabled": False})
	c.send("Emulation.setEmitTouchEventsForMouse", {"enabled": False})
	c.send("Network.enable")
	c.send("Network.setCacheDisabled", {"cacheDisabled": True})
	c.send("Storage.clearDataForOrigin", {"origin": BASE, "storageTypes": "service_workers,cache_storage"})
	c.navigate(BASE + "/index.html", timeout=30)
	time.sleep(1.2)
	c.evaluate("localStorage.clear()")
	c.navigate(BASE + "/index.html", timeout=30)
	time.sleep(1.2)

	def q(js, wait=0.35):
		c.evaluate(js)
		time.sleep(wait)

	def val(js):
		return c.evaluate(js).get("value")

	def names():
		return val(NAMES)

	def row_box(i):
		return val("(()=>{const r=document.querySelectorAll('#siteList .site-row')[%d];"
		           "const b=r.getBoundingClientRect();"
		           "return [Math.round(b.left+b.width/2),Math.round(b.top+b.height/2),Math.round(b.height)]})()" % i)

	def mouse_drag(i_from, i_to, below=True):
		x1, y1, _ = row_box(i_from)
		x2, y2, h = row_box(i_to)
		y2 = y2 + (h * 0.4 if below else -h * 0.4)
		# 先把指针移到位，再按下——跳着按有时拿不到 pointerdown
		c.send("Input.dispatchMouseEvent", {"type": "mouseMoved", "x": x1, "y": y1, "button": "none"})
		time.sleep(0.08)
		c.send("Input.dispatchMouseEvent", {"type": "mousePressed", "x": x1, "y": y1,
		                                    "button": "left", "buttons": 1, "clickCount": 1})
		time.sleep(0.08)
		for k in range(1, 9):
			c.send("Input.dispatchMouseEvent", {
				"type": "mouseMoved", "button": "left", "buttons": 1,
				"x": x1 + (x2 - x1) * k / 8, "y": y1 + (y2 - y1) * k / 8,
			})
			time.sleep(0.04)
		c.send("Input.dispatchMouseEvent", {"type": "mouseReleased", "x": x2, "y": y2,
		                                    "button": "left", "buttons": 0, "clickCount": 1})
		time.sleep(0.6)

	def touch_start(i, hold=0.5):
		c.evaluate("(()=>{const r=document.querySelectorAll('#siteList .site-row')[%d];"
		           "const b=r.getBoundingClientRect();"
		           "window.__t('touchstart',r,Math.round(b.left+b.width/2),Math.round(b.top+b.height/2))})()" % i)
		time.sleep(hold)

	def touch_move_to(i, steps=6):
		c.evaluate("""(()=>{
          const rows=[...document.querySelectorAll('#siteList .site-row')];
          const el=document.querySelector('#siteList .dragging');
          if(!el) return;
          const b=rows[%d].getBoundingClientRect();
          const x=b.left+b.width/2;
          const from=el.getBoundingClientRect().top, to=b.top+b.height*0.15;
          for(let k=1;k<=%d;k++) window.__t('touchmove',el,x,from+(to-from)*k/%d);
        })()""" % (i, steps, steps))
		time.sleep(0.25)

	def touch_end():
		c.evaluate("(()=>{const el=document.querySelector('#siteList .dragging');"
		           "window.__t('touchend',el||document.body,0,0)})()")
		time.sleep(0.6)

	# ---------- 起点：导入 4 个站 ----------
	q("document.querySelector('#btnMenu').click()")
	q("document.querySelector('#menu button[data-action=wipe]').click()")
	q("document.querySelector('#wipeGo').click()", 0.4)
	q("(()=>{const el=document.querySelector('#dgP');el.value='删除';el.dispatchEvent(new Event('input'))})()", 0.2)
	q("document.querySelector('#dgOk').click()", 0.8)
	with tempfile.NamedTemporaryFile("w", suffix=".csv", delete=False, encoding="utf-8") as f:
		f.write(CSV)
	path = f.name
	c.send("DOM.enable")
	root = c.send("DOM.getDocument", {"depth": -1})["root"]["nodeId"]
	node = c.send("DOM.querySelector", {"nodeId": root, "selector": "#fileInput"})["nodeId"]
	c.send("DOM.setFileInputFiles", {"files": [os.path.abspath(path)], "nodeId": node})
	time.sleep(1.5)
	q("document.querySelector('#impGo').click()", 0.9)
	q("document.querySelector('.tab[data-tab=sites]').click()", 0.5)
	before = names()
	check("导入 4 个站点", len(before) == 4, " / ".join(before))
	c.evaluate(TOUCH_HELPER)

	# ---------- 默认「最近更新」下不许拖 ----------
	check("默认排序不是自定义", val("document.querySelector('#siteSort .on').innerText") == "最近更新",
	      val("document.querySelector('#siteSort .on').innerText"))
	check("行上没有 draggable（不再走原生拖拽）",
	      val("document.querySelector('#siteList .site-row').getAttribute('draggable')") is None)
	mouse_drag(0, 1)
	check("最近更新下拖动无效", names() == before, " / ".join(names()))
	check("也没弹保存提示", "顺序已保存" not in val("document.body.innerText"))

	# ---------- 切到自定义 → 鼠标拖 ----------
	q("document.querySelector('#siteSort button[data-sort=manual]').click()", 0.5)
	check("排序条有自定义", "自定义" in val("document.querySelector('#siteSort').innerText"))
	check("给出拖动提示", "按住行拖到" in val("document.querySelector('#siteList').innerText"))
	mouse_drag(0, 1)
	after = names()
	check("鼠标拖动换位", after[0] == before[1] and after[1] == before[0], " / ".join(after))
	check("存盘提示出现", "顺序已保存" in val("document.body.innerText"))
	orders = val("(()=>{const s=JSON.parse(localStorage['ledger.v1']);"
	             "return s.accounts.slice().sort((a,b)=>a.order-b.order)"
	             ".map(a=>(a.name+(a.category||'')).trim()).join('|')})()")
	check("数据里的顺序与界面一致", orders.split("|") == after, orders)

	# ---------- 刷新后仍保持 ----------
	c.navigate(BASE + "/index.html", timeout=30)
	time.sleep(1.3)
	c.evaluate("document.querySelector('.tab[data-tab=sites]').click()")
	time.sleep(0.4)
	check("刷新后排序仍是自定义", val("document.querySelector('#siteSort .on').innerText") == "自定义",
	      val("document.querySelector('#siteSort .on').innerText"))
	check("刷新后顺序没丢", names() == after, " / ".join(names()))
	c.evaluate(TOUCH_HELPER)

	# ---------- 触摸：长按拖 ----------
	cur = names()
	touch_start(3)
	check("长按后进入拖拽态", val("document.querySelectorAll('#siteList .dragging').length") == 1)
	touch_move_to(0, steps=8)
	touch_end()
	after_touch = names()
	check("触摸长按把末行拖到了首位", after_touch[0] == cur[3], " / ".join(after_touch))
	check("四条没丢没重", sorted(after_touch) == sorted(cur), " / ".join(after_touch))

	# ---------- 滑动（没长按）不该被当成拖拽 ----------
	cur = names()
	c.evaluate("(()=>{const r=document.querySelectorAll('#siteList .site-row')[0];"
	           "const b=r.getBoundingClientRect();"
	           "window.__t('touchstart',r,Math.round(b.left+b.width/2),Math.round(b.top+b.height/2))})()")
	time.sleep(0.08)
	c.evaluate("(()=>{const r=document.querySelectorAll('#siteList .site-row')[0];const b=r.getBoundingClientRect();"
	           "window.__t('touchmove',r,Math.round(b.left+b.width/2),Math.round(b.top+b.height/2)+60)})()")
	time.sleep(0.1)
	c.evaluate("(()=>{const r=document.querySelectorAll('#siteList .site-row')[0];window.__t('touchend',r,0,0)})()")
	time.sleep(0.4)
	check("立刻滑动不算拖拽", names() == cur, " / ".join(names()))
	check("拖拽态已清干净", val("document.querySelectorAll('.dragging').length") == 0)
	check("body 的 dnd-lock 也摘了", val("document.body.classList.contains('dnd-lock')") is False)

	# ---------- 按钮上按下不应该起拖 ----------
	cur = names()
	x, y, _ = row_box(0)
	btn = val("(()=>{const b=document.querySelector('#siteList .site-row [data-fav]').getBoundingClientRect();"
	          "return [Math.round(b.left+b.width/2),Math.round(b.top+b.height/2)]})()")
	c.send("Input.dispatchMouseEvent", {"type": "mouseMoved", "x": btn[0], "y": btn[1], "button": "none"})
	time.sleep(0.06)
	c.send("Input.dispatchMouseEvent", {"type": "mousePressed", "x": btn[0], "y": btn[1],
	                                    "button": "left", "buttons": 1, "clickCount": 1})
	time.sleep(0.06)
	for k in range(1, 6):
		c.send("Input.dispatchMouseEvent", {"type": "mouseMoved", "button": "left", "buttons": 1,
		                                    "x": btn[0], "y": btn[1] + k * 20})
		time.sleep(0.04)
	c.send("Input.dispatchMouseEvent", {"type": "mouseReleased", "x": btn[0], "y": btn[1] + 100,
	                                    "button": "left", "buttons": 0, "clickCount": 1})
	time.sleep(0.5)
	check("从星标按钮上拖不会挪动顺序", names() == cur, " / ".join(names()))

	try:
		os.unlink(path)
	except OSError:
		pass

	print()
	print("全部通过" if fail == 0 else f"{fail} 项未通过")
	return 0 if fail == 0 else 1


if __name__ == "__main__":
	sys.exit(main())
