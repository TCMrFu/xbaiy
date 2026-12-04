#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
端到端验证「按身份」分组视图：
投一个 CSV（两个身份 + 一条没挂身份的记录）-> 切到分组页 ->
断言每个身份一张卡、站点落在正确的卡里、未关联单独成桶 -> 折叠与展开 -> 空库时的提示。

用法：python tools/group-view-check.py     （需本地服务在 :8772）
"""
import os
import sys
import tempfile
import time

sys.path.insert(0, r"C:/Users/Administrator/.workbuddy/skills/browser-automation-cdp/scripts")
from cdp import CDPClient  # noqa: E402

BASE = "http://127.0.0.1:8772"
CSV = """网站,邮箱,分类
淘宝,zhang@qq.com,
京东,zhang@qq.com,
GitHub,li@qq.com,开发
某某素材站,,设计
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
	c.send("Network.enable")
	c.send("Network.setCacheDisabled", {"cacheDisabled": True})
	c.send("Storage.clearDataForOrigin", {"origin": BASE, "storageTypes": "service_workers,cache_storage"})
	c.navigate(BASE + "/index.html", timeout=30)
	time.sleep(1.2)
	# 上一套测试可能在同一个 origin 里留下打码开关或应用锁，先复位再断言明文
	c.evaluate("localStorage.removeItem('ledger.mask');localStorage.removeItem('ledger.lock');localStorage.removeItem('ledger.lock.fail')")
	c.navigate(BASE + "/index.html", timeout=30)
	time.sleep(1.2)

	def q(js, wait=0.45):
		c.evaluate(js)
		time.sleep(wait)

	def val(js):
		return c.evaluate(js).get("value")

	def text(sel):
		return val(f"(document.querySelector('{sel}')||{{}}).innerText||''")

	# 0) 清空 -> 分组页应给出空态提示
	q("document.querySelector('#btnMenu').click()")
	q("document.querySelector('#menu button[data-action=wipe]').click()")
	q("document.querySelector('#wipeGo').click()", 0.4)
	q("(()=>{const el=document.querySelector('#dgP');el.value='删除';el.dispatchEvent(new Event('input'))})()", 0.2)
	q("document.querySelector('#dgOk').click()", 0.7)
	q("document.querySelector('.tab[data-tab=groups]').click()", 0.5)
	check("空库时有提示", "还没有身份" in text("#groupList"), text("#groupList")[:40])

	# 1) 导入 CSV
	with tempfile.NamedTemporaryFile("w", suffix=".csv", delete=False, encoding="utf-8") as f:
		f.write(CSV)
	path = f.name
	c.send("DOM.enable")
	root = c.send("DOM.getDocument", {"depth": -1})["root"]["nodeId"]
	node = c.send("DOM.querySelector", {"nodeId": root, "selector": "#fileInput"})["nodeId"]
	c.send("DOM.setFileInputFiles", {"files": [os.path.abspath(path)], "nodeId": node})
	time.sleep(1.5)
	q("document.querySelector('#impGo').click()", 0.9)

	# 2) 关掉打码，才能按明文断言归属
	q("document.querySelector('#btnMask').click()", 0.5)
	q("document.querySelector('.tab[data-tab=groups]').click()", 0.6)

	cards = val("document.querySelectorAll('#groupList .group-card').length")
	check("三张卡：两个身份 + 未关联", cards == 3, cards)

	heads = val("[...document.querySelectorAll('.group-head .group-name')].map(e=>e.innerText).join(' | ')")
	check("组标题带身份明文", "zhang@qq.com" in heads and "li@qq.com" in heads, heads)
	check("未关联单独成桶", "未关联身份" in heads, heads)

	first = val("(()=>{const c=document.querySelectorAll('.group-card')[0];return [...c.querySelectorAll('.site-name')].map(e=>e.innerText.replace(/\\s+/g,' ')).join(',')})()")
	check("站点最多的组排在最前", "淘宝" in first and "京东" in first, first)

	li = val("(()=>{const c=[...document.querySelectorAll('.group-card')].find(x=>x.innerText.includes('li@qq.com'));return c?[...c.querySelectorAll('.site-name')].map(e=>e.innerText.replace(/\\s+/g,' ')).join(','):''})()")
	check("li@qq.com 名下只有 GitHub", li.startswith("GitHub") and "淘宝" not in li, li)

	un = val("(()=>{const c=[...document.querySelectorAll('.group-card')].find(x=>x.innerText.includes('未关联身份'));return c?[...c.querySelectorAll('.site-name')].map(e=>e.innerText.replace(/\\s+/g,' ')).join(','):''})()")
	check("没挂身份的站进未关联桶", "素材站" in un, un)

	counts = val("[...document.querySelectorAll('.group-count')].map(e=>e.innerText).join(',')")
	check("每组计数正确", counts == "2,1,1", counts)

	# 3) 折叠与展开
	q("document.querySelectorAll('.group-head')[0].click()", 0.4)
	closed = val("document.querySelectorAll('.group-card')[0].classList.contains('closed')")
	hidden = val("(()=>{const b=document.querySelectorAll('.group-card')[0].querySelector('.group-body');return getComputedStyle(b).display})()")
	check("点标题折叠", closed is True and hidden == "none", f"closed={closed} display={hidden}")
	check("折叠状态写进 aria", val("document.querySelectorAll('.group-head')[0].getAttribute('aria-expanded')") == "false")
	q("document.querySelectorAll('.group-head')[0].click()", 0.4)
	check("再点展开", val("document.querySelectorAll('.group-card')[0].classList.contains('closed')") is False)

	# 4) 折叠状态在重新渲染后保持（导入一条再撤销会触发两次 commit -> render）
	q("document.querySelectorAll('.group-head')[1].click()", 0.3)
	q("document.querySelector('#btnMask').click()", 0.5)
	still = val("document.querySelectorAll('.group-card')[1].classList.contains('closed')")
	check("重新渲染后折叠保持", still is True)

	try:
		os.unlink(path)
	except OSError:
		pass

	print()
	print("全部通过" if fail == 0 else f"{fail} 项未通过")
	return 0 if fail == 0 else 1


if __name__ == "__main__":
	sys.exit(main())
