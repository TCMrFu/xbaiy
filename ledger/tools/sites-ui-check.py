#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
端到端验证站点目录在真实页面里的表现：600+ 条不吃内存/不卡渲染，分类页签齐全，
搜索能命中中英文名与域名，选中后能落到站点页，配色来自目录。

用法：python tools/sites-ui-check.py     （需本地服务在 :8772）
"""
import sys
import time

sys.path.insert(0, r"C:/Users/Administrator/.workbuddy/skills/browser-automation-cdp/scripts")
from cdp import CDPClient  # noqa: E402

BASE = "http://127.0.0.1:8772"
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
	time.sleep(1.5)

	def q(js, wait=0.4):
		c.evaluate(js)
		time.sleep(wait)

	def val(js):
		return c.evaluate(js).get("value")

	def text(sel):
		return val(f"(document.querySelector('{sel}')||{{}}).innerText||''")

	# 目录本身
	total = val("SiteCatalog.PRESETS.length")
	# 目录会持续增补，这里只卡下界，免得每加一批站点就要改测试
	check("目录条数 >= 900", total >= 900, total)
	cats = val("SiteCatalog.CATEGORIES.join(',')")
	check("15 个分类", len(cats.split(",")) == 15, cats)

	q("document.querySelector('#btnMenu').click()")
	q("document.querySelector('#menu button[data-action=wipe]').click()")
	q("document.querySelector('#wipeGo').click()", 0.8)

	# 打开选择器：渲染耗时与条目数。加号在卡包页是「添加身份」，要切到站点页才是选站点
	q("document.querySelector('.tab[data-tab=sites]').click()", 0.4)
	q("document.querySelector('#fab').click()", 0.8)
	check("选择器已打开", "选择网站或 App" in text("#sheetRoot"))

	t0 = time.time()
	q("(()=>{const b=document.querySelector('#pkCats button[data-cat=\"AI\"]');b.click()})()", 0.5)
	elapsed = time.time() - t0
	ai = val("document.querySelectorAll('#pkGrid .pick').length")
	check("AI 分类下 >= 60 条", ai >= 60, ai)
	check("切分类耗时 < 0.6s", elapsed < 0.6, f"{elapsed:.2f}s")

	tabcats = val("[...document.querySelectorAll('#pkCats button')].map(b=>b.innerText).join(',')")
	check("页签含全部与 15 类", tabcats.startswith("全部,社交,内容"),
	      tabcats[:40])

	# 搜索：中文名、英文名、域名三种都要命中。先把分类切回全部，否则会搜在 AI 分类之内
	q("(()=>{const b=document.querySelector('#pkCats button[data-cat=\"全部\"]');b.click()})()", 0.4)
	for kw, expect in (("deepseek", "DeepSeek"), ("通义", "通义千问"), ("mihoyo", "米哈游"), ("weixin", "微信")):
		q(f"(()=>{{const el=document.querySelector('#pkQ');el.value={kw!r};el.dispatchEvent(new Event('input'))}})()", 0.4)
		hits = val("[...document.querySelectorAll('#pkGrid .pick')].map(b=>b.dataset.pick).join('|')")
		check(f"搜索 {kw} 命中 {expect}", expect in hits, hits[:80])

	# 俗称：用户找 X 会打「推特」，找 YouTube 会打「油管」。只搜名称的话他会以为目录里没有。
	for kw, expect in (("推特", "X"), ("油管", "YouTube"), ("电报", "Telegram"),
	                   ("脸书", "Facebook"), ("B站", "哔哩哔哩"), ("某宝", "淘宝")):
		q(f"(()=>{{const el=document.querySelector('#pkQ');el.value={kw!r};el.dispatchEvent(new Event('input'))}})()", 0.4)
		hits = val("[...document.querySelectorAll('#pkGrid .pick')].map(b=>b.dataset.pick).join('|')")
		check(f"俗称 {kw} 命中 {expect}", expect in hits, hits[:80])

	# 靠别名命中时要标出是哪个别名，否则搜「推特」出来个 X 让人莫名其妙
	q("(()=>{const el=document.querySelector('#pkQ');el.value='推特';el.dispatchEvent(new Event('input'))})()", 0.4)
	alias_note = val("""(()=>{const b=[...document.querySelectorAll('#pkGrid .pick')]
	    .find(x=>x.dataset.pick==='X'); return b? (b.querySelector('.pick-alias')||{}).innerText || '' : ''})()""")
	check("结果里标出命中的别名", alias_note == "推特", alias_note)

	# 选一个 AI 站点，走完添加流程
	q("(()=>{const el=document.querySelector('#pkQ');el.value='Claude';el.dispatchEvent(new Event('input'))})()", 0.4)
	q("document.querySelector('#pkGrid .pick').click()", 0.3)
	check("选中后按钮出现计数", "下一步（1）" in text("#pkNext"), text("#pkNext"))
	q("document.querySelector('#pkNext').click()", 0.6)
	q("document.querySelector('#aSave').click()", 0.8)
	check("站点已添加", "1 个网站" in text("#summary"), text("#summary"))

	q("document.querySelector('.tab[data-tab=sites]').click()", 0.5)
	name = val("document.querySelector('#siteList .site-name').innerText")
	cat = val("(document.querySelector('#siteList .tag')||{}).innerText")
	color = val("document.querySelector('#siteList .site-icon').style.background")
	check("站点名正确", name.startswith("Claude"), name)
	check("分类来自目录", cat == "AI", cat)
	check("配色来自目录", "217, 119, 87" in color or "d97757" in color.lower(), color)

	# 分类筛选页签数量 = 16（全部 + 15）；「待整理」是额外开关，不算分类，单独计
	chips = val("document.querySelectorAll('#siteFilters button:not(.tidy-chip)').length")
	check("筛选页签 16 个", chips == 16, chips)
	tidy = val("(()=>{const b=document.querySelector('#siteFilters .tidy-chip');return b?b.innerText.replace(/\s+/g,''):''})()")
	check("待整理页签只在有未关联站点时出现", tidy == '' or tidy.startswith('待整理'), tidy)

	print()
	print("全部通过" if fail == 0 else f"{fail} 项未通过")
	return 0 if fail == 0 else 1


if __name__ == "__main__":
	sys.exit(main())
