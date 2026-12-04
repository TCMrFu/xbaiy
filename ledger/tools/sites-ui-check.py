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
	q("document.querySelector('#wipeGo').click()", 0.4)
	q("(()=>{const el=document.querySelector('#dgP');el.value='删除';el.dispatchEvent(new Event('input'))})()", 0.2)
	q("document.querySelector('#dgOk').click()", 0.8)

	# 顶栏只留软件名，不再挂「N 个身份 · N 个网站」的总览
	check("顶栏没有总览行", val("!!document.querySelector('#summary')") is False,
	      val("!!document.querySelector('#summary')"))
	check("顶栏只剩标题", text(".brand").strip() == "账号簿", text(".brand"))

	# 添加身份的「标签」是可选项，不用手打
	q("document.querySelector('.tab[data-tab=wallet]').click()", 0.4)
	q("document.querySelector('#addIdentity').click()", 0.8)
	check("标签不是输入框", val("!!document.querySelector('#fLabel')") is False,
	      val("!!document.querySelector('#fLabel')"))
	labels = val("[...document.querySelectorAll('#fLabelSeg button')].map(b=>b.dataset.label).join(',')")
	check("标签是可选按钮", labels.startswith(",主力,小号"), labels)
	check("默认「不设」", val("(document.querySelector('#fLabelSeg .on')||{}).dataset.label") == '',
	      val("(document.querySelector('#fLabelSeg .on')||{}).dataset.label"))
	q("document.querySelector('#fLabelSeg [data-label=\"工作\"]').click()", 0.3)
	check("点一下就能选中", val("(document.querySelector('#fLabelSeg .on')||{}).dataset.label") == "工作",
	      val("(document.querySelector('#fLabelSeg .on')||{}).dataset.label"))
	check("标签选项换行铺开，不用横向滑",
	      val("(function(){var e=document.querySelector('#fLabelSeg');return e.scrollWidth<=e.clientWidth+1})()") is True,
	      val("(function(){var e=document.querySelector('#fLabelSeg');return e.scrollWidth+'/'+e.clientWidth})()"))
	q("document.querySelector('#sheetCancel').click()", 0.4)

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

	# 分类栏默认只露常用的几个（全部 + 钉住的分类），其余收进「更多」。
	# 15 个分类一字排开时，常用的反而要横向滚着找。
	def pk_bar():
		return val("[...document.querySelectorAll('#pkCats button')].map(b=>b.dataset.cat||b.dataset.pkmore||'?').join(',')")

	bar = pk_bar()
	check("分类栏默认 4 个分类 + 更多", bar == "全部,社交,AI,购物,1", bar)
	q("document.querySelector('#pkCats [data-pkmore]').click()", 0.5)
	full = pk_bar()
	check("展开后 15 类都在", len([x for x in full.split(',') if x != '1']) == 16, full)
	check("展开后没漏分类", full.split(',')[1] == '社交' and full.endswith('海外'), full[:40])
	check("折叠项 12 个", val("document.querySelectorAll('#pkCats .is-folded').length") == 12,
	      val("document.querySelectorAll('#pkCats .is-folded').length"))
	# 从「更多」里选一个，选完自动收起，但选中的那个要留在可见处
	q("document.querySelector('#pkCats button[data-cat=\"开发\"]').click()", 0.5)
	after = pk_bar()
	check("选折叠分类后自动收起", '1' in after.split(','), after)
	check("选中的分类留在栏里", '开发' in after.split(','), after)
	check("选中的分类是选中态",
	      val("document.querySelector('#pkCats button[data-cat=\"开发\"]').className") == 'on',
	      val("document.querySelector('#pkCats button[data-cat=\"开发\"]').className"))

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
	# 总览行已移除，数量直接读数据
	summary = val("(function(){var s=JSON.parse(localStorage['ledger.v1']);"
	              "return s.identities.length+' 个身份 · '+s.accounts.length+' 个网站与 App'})()")
	check("站点已添加", "1 个网站" in summary, summary)

	q("document.querySelector('.tab[data-tab=sites]').click()", 0.5)
	name = val("document.querySelector('#siteList .site-name').innerText")
	cat = val("(document.querySelector('#siteList .tag')||{}).innerText")
	color = val("document.querySelector('#siteList .site-icon').style.background")
	check("站点名正确", name.startswith("Claude"), name)
	check("分类来自目录", cat == "AI", cat)
	check("配色来自目录", "217, 119, 87" in color or "d97757" in color.lower(), color)

	# 分类筛选页签默认只露 4 个（全部 + 社交/AI/购物）+「更多」；
	# 「待整理」是额外开关，不算分类，单独计
	chips = val("[...document.querySelectorAll('#siteFilters button:not(.tidy-chip)')].map(b=>b.dataset.cat||b.dataset.more||'?').join(',')")
	check("筛选栏默认 4 个分类 + 更多", chips == "全部,社交,AI,购物,1", chips)
	q("document.querySelector('#siteFilters [data-more]').click()", 0.5)
	# 展开后 15 个分类都要能点到；当前选中的分类若本来被折叠，会额外留在前面
	# （splitCats 的行为），所以数量不写死，只校验覆盖完整
	expanded = val("[...document.querySelectorAll('#siteFilters button[data-cat]')].map(b=>b.dataset.cat).join(',')")
	missing = [c for c in val("SiteCatalog.CATEGORIES") if c not in expanded.split(',')]
	check("展开后 15 个分类都能点到", missing == [], missing)
	check("展开后出现「改常用」", val("!!document.querySelector('#siteFilters [data-pin-edit]')") is True,
	      val("!!document.querySelector('#siteFilters [data-pin-edit]')"))
	# 展开就该一次看全：换行，而不是让人继续横向滑
	check("展开后换行显示", 'expanded' in (val("document.querySelector('#siteFilters').className") or ''),
	      val("document.querySelector('#siteFilters').className"))
	check("展开后不需要横向滚动",
	      val("(function(){var e=document.querySelector('#siteFilters');return e.scrollWidth<=e.clientWidth+1})()") is True,
	      val("(function(){var e=document.querySelector('#siteFilters');return e.scrollWidth+'/'+e.clientWidth})()"))
	# 收起时也必须一屏放得下 4 个分类 + 更多，否则「更多」会被挤出屏幕
	q("document.querySelector('#siteFilters [data-more]').click()", 0.5)
	check("收起后不横向溢出",
	      val("(function(){var e=document.querySelector('#siteFilters');return e.scrollWidth<=e.clientWidth+1})()") is True,
	      val("(function(){var e=document.querySelector('#siteFilters');return e.scrollWidth+'/'+e.clientWidth})()"))
	q("document.querySelector('#siteFilters [data-more]').click()", 0.5)
	q("document.querySelector('#siteFilters [data-more]').click()", 0.5)
	tidy = val("(()=>{const b=document.querySelector('#siteFilters .tidy-chip');return b?b.innerText.replace(/\s+/g,''):''})()")
	check("待整理页签只在有未关联站点时出现", tidy == '' or tidy.startswith('待整理'), tidy)

	# 改常用：把「金融」钉上去、把「社交」撤下来，栏里应该跟着变，并且存得住
	q("document.querySelector('#siteFilters [data-more]').click()", 0.4)
	q("document.querySelector('#siteFilters [data-pin-edit]').click()", 0.6)
	check("改常用面板打开", "常用分类" in text("#sheetRoot"), text("#sheetRoot")[:40])
	q("document.querySelector('#pinGrid [data-pin=\"金融\"]').click()", 0.3)
	q("document.querySelector('#pinGrid [data-pin=\"社交\"]').click()", 0.3)
	q("document.querySelector('#pinGo').click()", 0.8)
	pinned = val("""[...document.querySelectorAll('#siteFilters button')]
	    .map(b=>b.dataset.cat||'').filter(x=>x && x!=='__tidy').join(',')""")
	check("钉住的分类出现在栏里", "金融" in pinned.split(','), pinned)
	check("撤下的分类收进更多", "社交" not in pinned.split(','), pinned)
	check("偏好写进了 localStorage",
	      val("localStorage.getItem('ledger.catPins')") == '["AI","购物","金融"]',
	      val("localStorage.getItem('ledger.catPins')"))
	# 撤掉这个偏好，别影响后面的用例，也别把测试环境的状态带到下一次
	q("localStorage.removeItem('ledger.catPins')", 0.2)
	q("location.reload()", 2.5)
	# 「待整理」也用 data-cat（值是 __tidy），不算分类，这里排除掉
	restored = val("""[...document.querySelectorAll('#siteFilters button')]
	    .map(b=>b.dataset.cat||b.dataset.more||'')
	    .filter(x=>x && x!=='__tidy').join(',')""")
	check("清掉偏好后回到默认 4 个", restored == "全部,社交,AI,购物,1", restored)

	print()
	print("全部通过" if fail == 0 else f"{fail} 项未通过")
	return 0 if fail == 0 else 1


if __name__ == "__main__":
	sys.exit(main())
