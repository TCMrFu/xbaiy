#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
端到端验证搜索 / 收藏置顶 / 排序 / 回收站：
导入一批数据 -> 搜索（名称、邮箱、域名、AND 多词、无结果态、清空）-> 收藏并确认置顶
-> 切排序 -> 删除站点进回收站 -> 从菜单恢复并确认关联接回。

用法：python tools/search-trash-check.py     （需本地服务在 :8772）
"""
import os
import sys
import tempfile
import time

sys.path.insert(0, r"C:/Users/Administrator/.workbuddy/skills/browser-automation-cdp/scripts")
from cdp import CDPClient  # noqa: E402

BASE = "http://127.0.0.1:8772"
CSV = """网站,邮箱,分类,备注
淘宝,zhang@qq.com,,
京东,zhang@qq.com,,
GitHub,zhang@qq.com,开发,主力账号
Notion,li@qq.com,效率,团队空间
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
	c.evaluate("localStorage.removeItem('ledger.mask');localStorage.removeItem('ledger.lock');"
	           "localStorage.removeItem('ledger.lock.fail');localStorage.removeItem('ledger.trash');"
	           "localStorage.removeItem('ledger.sort')")  # 排序是显示偏好，留着会串到下一条用例
	c.navigate(BASE + "/index.html", timeout=30)
	time.sleep(1.2)

	def q(js, wait=0.4):
		c.evaluate(js)
		time.sleep(wait)

	def val(js):
		return c.evaluate(js).get("value")

	def text(sel):
		return val(f"(document.querySelector('{sel}')||{{}}).innerText||''")

	def names():
		return val("[...document.querySelectorAll('#siteList .site-name')].map(e=>e.innerText.replace(/\\s+/g,' ')).join('|')")

	def search(kw):
		q("(()=>{const el=document.querySelector('#siteQ');el.value=%r;el.dispatchEvent(new Event('input'))})()" % kw, 0.4)

	# 清空全部数据要先过验证：只点「确认清空」不该有任何效果
	q("document.querySelector('#btnMenu').click()")
	q("document.querySelector('#menu button[data-action=wipe]').click()")
	q("document.querySelector('#wipeGo').click()", 0.5)
	check("清库要先验证", "确认操作" in text("#sheetRoot"), text("#sheetRoot")[:40].replace("\n", " "))
	check("没输确认词时按钮不可点", val("document.querySelector('#dgOk').disabled") is True)
	q("document.querySelector('#sheetCancel').click()", 0.4)

	# 起点：清空 + 导入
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
	check("导入 4 个站点", val("document.querySelectorAll('#siteList .site-row').length") == 4, names())

	# 分类页签带计数。分类栏默认只露常用几个，「购物」「开发」多半在「更多」里，
	# 所以先展开再查计数——计数本身对每个分类都要准，不管它是露着还是折着。
	chips = val("[...document.querySelectorAll('#siteFilters button')].map(b=>b.innerText.replace(/\\s+/g,'')).join(',')")
	check("默认栏里能看到常用分类的计数", "全部4" in chips, chips)
	q("document.querySelector('#siteFilters [data-more]').click()", 0.5)
	chips = val("[...document.querySelectorAll('#siteFilters button')].map(b=>b.innerText.replace(/\\s+/g,'')).join(',')")
	check("页签带计数", "全部4" in chips and "购物2" in chips and "开发1" in chips, chips)
	q("document.querySelector('#siteFilters [data-more]').click()", 0.5)

	# 搜索：名称 / 域名 / 邮箱 / 多词 / 无结果
	search("github")
	check("搜名称", "GitHub" in names() and "淘宝" not in names(), names())
	search("taobao")
	check("搜域名", "淘宝" in names() and "GitHub" not in names(), names())
	search("li@qq.com")
	check("搜邮箱只出它注册的站", "Notion" in names() and "GitHub" not in names(), names())
	search("zhang@qq.com 开发")
	check("多词 AND", "GitHub" in names() and "淘宝" not in names(), names())
	hl = val("document.querySelectorAll('#siteList mark').length")
	check("命中高亮", hl >= 1, hl)
	search("zzzz")
	check("无结果给出提示", "没找到" in text("#siteList"), text("#siteList")[:40])
	q("document.querySelector('#siteQClear').click()", 0.5)
	check("清空恢复全部", val("document.querySelectorAll('#siteList .site-row').length") == 4)
	check("清空按钮随之隐藏", val("document.querySelector('#siteQClear').hidden") is True)

	# 收藏置顶
	sortbar = val("[...document.querySelectorAll('#siteSort button')].map(b=>b.innerText).join(',')")
	check("排序条四档（含自定义）", sortbar == "最近更新,名称,分类,自定义", sortbar)
	q("document.querySelector('#siteSort button[data-sort=name]').click()", 0.5)
	first_before = names().split("|")[0]
	q("(()=>{const b=[...document.querySelectorAll('#siteList .fav-btn')].find(x=>x.closest('.site-row').innerText.includes('淘宝'));b.click()})()", 0.6)
	first_after = names().split("|")[0]
	check("收藏后置顶", "淘宝" in first_after and first_after != first_before, f"{first_before} -> {first_after}")
	check("收藏行有左侧标记", val("document.querySelectorAll('#siteList .site-row.fav').length") == 1)
	check("星标为按下态", val("document.querySelector('#siteList .fav-btn.on').getAttribute('aria-pressed')") == "true")

	# 待整理：一个不挂身份的站点 -> 页签出现、分组页摘要、点「去整理」跳过去
	q("(()=>{const r=[...document.querySelectorAll('#siteList .site-row')].find(x=>x.innerText.includes('Notion'));r.querySelector('[data-edit-acc]').click()})()", 0.6)
	# 把已选中的身份全部取消勾选，制造一个「未关联」的站点
	q("(()=>{document.querySelectorAll('#idPicks .identity-row.on').forEach(b=>b.click())})()", 0.4)
	q("document.querySelector('#aSave').click()", 0.9)
	chips2 = val("[...document.querySelectorAll('#siteFilters button')].map(b=>b.innerText.replace(/\\s+/g,'')).join(',')")
	check("待整理页签出现", "待整理" in chips2, chips2)
	q("document.querySelector('#siteFilters .tidy-chip').click()", 0.5)
	check("待整理只剩未关联的站", val("document.querySelectorAll('#siteList .site-row').length") == 1, names())
	check("待整理给了解释", "还没关联身份" in text("#siteList"))
	q("document.querySelector('.tab[data-tab=groups]').click()", 0.5)
	check("分组页有待整理摘要", "没关联身份" in text("#groupList"), text("#groupList")[:60].replace("\n", " "))
	q("document.querySelector('[data-tidy-go]').click()", 0.6)
	check("去整理跳到站点页并筛好",
	      "on" in (val("(document.querySelector('#siteFilters .tidy-chip')||{}).className") or "")
	      and val("!!document.querySelector('#view-sites.active')") is True)
	q("document.querySelector('#siteFilters button[data-cat=全部]').click()", 0.5)

	# 点域名开网站：先确认，链接正确
	q("(()=>{const d=document.querySelector('#siteList [data-open]');d.click()})()", 0.5)
	check("点域名弹确认", "打开网站" in text("#sheetRoot"), text("#sheetRoot")[:40].replace("\n", " "))
	check("是个按钮，不是 target=_blank 链接", val("document.querySelector('#openGo').tagName") == "BUTTON")
	# 打桩 window.open：桌面/浏览器路径应当以 _blank + noopener 开新标签。
	# 原生壳里走的是 location.href（Capacitor 没开多窗口，target=_blank 会被吞），那条路径靠真机验。
	q("window.__opened=[];window.open=(u,t,f)=>{window.__opened.push([u,t,f]);return null}", 0.2)
	q("document.querySelector('#openGo').click()", 0.5)
	opened = val("JSON.stringify(window.__opened[0]||null)")
	check("以 https + _blank + noopener 打开", opened == '["https://taobao.com","_blank","noopener"]', opened)
	check("点完自动收起面板", val("document.querySelector('#sheetRoot').children.length") == 0)
	q("(()=>{const b=document.querySelector('#sheetClose')||document.querySelector('#sheetCancel');if(b)b.click()})()", 0.4)

	# 删除进回收站
	q("(()=>{const r=[...document.querySelectorAll('#siteList .site-row')].find(x=>x.innerText.includes('Notion'));r.querySelector('[data-edit-acc]').click()})()", 0.6)
	q("document.querySelector('#aDelete').click()", 0.9)
	check("删除后少一条", val("document.querySelectorAll('#siteList .site-row').length") == 3, names())
	q("document.querySelector('#btnMenu').click()", 0.3)
	badge = val("(document.querySelector('#trashN')||{}).textContent||''")
	check("菜单角标显示条数", badge == "1", badge)
	q("document.querySelector('#menu button[data-action=trash]').click()", 0.6)
	check("回收站里有它", "Notion" in text("#sheetRoot"), text("#sheetRoot")[:80].replace("\n", " "))
	check("显示剩余天数", "还有 30 天" in text("#sheetRoot"))
	q("document.querySelector('[data-restore]').click()", 0.9)
	check("恢复后回到 4 条", val("document.querySelectorAll('#siteList .site-row').length") == 4, names())
	notion = val("(()=>{const r=[...document.querySelectorAll('#siteList .site-row')].find(x=>x.innerText.includes('Notion'));return r?r.innerText.replace(/\\s+/g,' '):''})()")
	# 前面为了造「待整理」故意解除了 Notion 的身份关联，所以恢复后应当保持未关联
	check("恢复后状态与删除前一致", "未关联身份" in notion and "效率" in notion, notion)
	q("document.querySelector('#btnMenu').click()", 0.3)
	check("恢复后角标消失", val("document.querySelector('#menu button[data-action=trash]').innerText.replace(/\\s+/g,'')") == "回收站",
	      val("document.querySelector('#menu button[data-action=trash]').innerText"))

	# 清空回收站同样要验证：取消不该动数据，输错词按钮也不亮
	q("(()=>{const r=[...document.querySelectorAll('#siteList .site-row')].find(x=>x.innerText.includes('Notion'));r.querySelector('[data-edit-acc]').click()})()", 0.6)
	q("document.querySelector('#aDelete').click()", 0.9)
	q("document.querySelector('#btnMenu').click()", 0.3)
	q("document.querySelector('#menu button[data-action=trash]').click()", 0.6)
	q("document.querySelector('#trashEmpty').click()", 0.5)
	check("清空回收站要先验证", "确认操作" in text("#sheetRoot"), text("#sheetRoot")[:40].replace("\n", " "))
	check("确认词不对时按钮不可点",
	      val("(()=>{const el=document.querySelector('#dgP');el.value='清';el.dispatchEvent(new Event('input'));return document.querySelector('#dgOk').disabled})()") is True)
	q("document.querySelector('#sheetCancel').click()", 0.6)
	check("取消后回到回收站且内容还在", "Notion" in text("#sheetRoot"), text("#sheetRoot")[:60].replace("\n", " "))
	q("document.querySelector('#trashEmpty').click()", 0.5)
	q("(()=>{const el=document.querySelector('#dgP');el.value='清空';el.dispatchEvent(new Event('input'))})()", 0.2)
	check("输对确认词后按钮可点", val("document.querySelector('#dgOk').disabled") is False)
	q("document.querySelector('#dgOk').click()", 0.9)
	check("清空后落库为空", val("JSON.parse(localStorage.getItem('ledger.trash')||'[]').length") == 0,
	      val("localStorage.getItem('ledger.trash')"))
	check("清空后面板收起", val("document.querySelector('#sheetRoot').children.length") == 0)
	q("document.querySelector('#btnMenu').click()", 0.3)
	check("清空后角标消失", val("(document.querySelector('#trashN')||{}).hidden") is True)
	q("document.body.click()", 0.3)
	check("清空回收站不影响站点", val("document.querySelectorAll('#siteList .site-row').length") == 3,
	      val("document.querySelectorAll('#siteList .site-row').length"))

	# 开了应用锁就验 PIN：词谁都会打，PIN 才是「证明是你」。且必须走 AppLock.verify，
	# 这样失败计数与等待期跟锁屏共用，不能从这个入口白试。
	# 先往回收站里塞一条，好验证「清空全部数据」会把回收站一起清掉。
	q("(()=>{const r=[...document.querySelectorAll('#siteList .site-row')].find(x=>x.innerText.includes('GitHub'));r.querySelector('[data-edit-acc]').click()})()", 0.6)
	q("document.querySelector('#aDelete').click()", 0.9)
	check("回收站里先有 1 条", val("JSON.parse(localStorage.getItem('ledger.trash')||'[]').length") == 1,
	      val("localStorage.getItem('ledger.trash')"))
	q("document.querySelector('#btnMenu').click()", 0.3)
	q("document.querySelector('#menu button[data-action=lock]').click()", 0.5)
	q("(()=>{document.querySelector('#lockP1').value='246896';document.querySelector('#lockP2').value='246896'})()", 0.2)
	q("document.querySelector('#lockSet').click()", 1.4)
	check("应用锁已开启", val("!!JSON.parse(localStorage.getItem('ledger.lock')||'null')") is True)
	# 回收站里是账号值和备注的原样快照，开锁之后必须跟主账本一样变成密文
	traw = val("localStorage.getItem('ledger.trash')||''")
	check("开启应用锁后回收站变密文", "ledgerEncrypted" in traw and "github.com" not in traw, traw[:60])
	check("主账本也变密文", "ledgerEncrypted" in (val("localStorage.getItem('ledger.v1')") or ""),
	      (val("localStorage.getItem('ledger.v1')") or "")[:40])

	# 关锁：顺序是「先写明文、成功了再摘锁」。反过来会在 setItem 失败时把加密信封
	# 留在盘上，下次启动当明文解析 → 空库。这里验正常路径能全身而退。
	q("document.querySelector('#btnMenu').click()", 0.3)
	q("document.querySelector('#menu button[data-action=lock]').click()", 0.6)
	q("document.querySelector('#lockOff').click()", 0.5)
	q("(()=>{document.querySelector('#offPin').value='246896'})()", 0.2)
	q("document.querySelector('#offGo').click()", 1.6)
	sraw = val("localStorage.getItem('ledger.v1')||''")
	check("关锁后账本回到明文", "ledgerEncrypted" not in sraw and "identities" in sraw, sraw[:50])
	check("关锁后数据没丢", val("document.querySelectorAll('#siteList .site-row').length") == 2,
	      val("document.querySelectorAll('#siteList .site-row').length"))
	ttraw = val("localStorage.getItem('ledger.trash')||''")
	check("关锁后回收站回到明文", "ledgerEncrypted" not in ttraw, ttraw[:50])
	check("关锁后回收站条目还在", val("JSON.parse(localStorage.getItem('ledger.trash')||'[]').length") == 1, ttraw[:60])

	# 再开一次锁，验「清空全部数据」在开锁状态下的验证流程
	q("document.querySelector('#btnMenu').click()", 0.3)
	q("document.querySelector('#menu button[data-action=lock]').click()", 0.5)
	q("(()=>{document.querySelector('#lockP1').value='246896';document.querySelector('#lockP2').value='246896'})()", 0.2)
	q("document.querySelector('#lockSet').click()", 1.6)
	check("二次开启应用锁", val("!!JSON.parse(localStorage.getItem('ledger.lock')||'null')") is True)
	q("document.querySelector('#btnMenu').click()", 0.3)
	q("document.querySelector('#menu button[data-action=wipe]').click()", 0.5)
	q("document.querySelector('#wipeGo').click()", 0.6)
	check("开锁后要的是 PIN", val("document.querySelector('#dgP').type") == "password",
	      val("(document.querySelector('#dgP')||{}).type"))
	check("提示里点名 PIN", "PIN" in text("#sheetRoot"), text("#sheetRoot")[:50].replace("\n", " "))
	q("(()=>{const el=document.querySelector('#dgP');el.value='0000';el.dispatchEvent(new Event('input'))})()", 0.2)
	q("document.querySelector('#dgOk').click()", 1.2)
	check("PIN 错时不清库", val("document.querySelectorAll('#siteList .site-row').length") == 2,
	      val("document.querySelectorAll('#siteList .site-row').length"))
	check("PIN 错后面板留着", "确认操作" in text("#sheetRoot"))
	q("(()=>{const el=document.querySelector('#dgP');el.value='246896';el.dispatchEvent(new Event('input'))})()", 0.2)
	q("document.querySelector('#dgOk').click()", 1.6)
	check("PIN 对了才清库", val("document.querySelectorAll('#siteList .site-row').length") == 0,
	      val("document.querySelectorAll('#siteList .site-row').length"))
	check("清库时一并解掉应用锁", val("localStorage.getItem('ledger.lock')") is None)
	check("清库时把回收站也清掉", val("JSON.parse(localStorage.getItem('ledger.trash')||'[]').length") == 0,
	      val("localStorage.getItem('ledger.trash')"))

	try:
		os.unlink(path)
	except OSError:
		pass

	print()
	print("全部通过" if fail == 0 else f"{fail} 项未通过")
	return 0 if fail == 0 else 1


if __name__ == "__main__":
	sys.exit(main())
