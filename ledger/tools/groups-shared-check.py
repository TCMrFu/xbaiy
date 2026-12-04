#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
验证这一轮的三处改动：

1. 目录补进大陆主流 App（含微信登录常见那批），且能被导入按名称/域名认出来
2. 「按身份」视图里，两个账号都注册过的站点（如 GitHub）只完整出现一次，
   后续卡片收成一行可展开的引用，展开后不丢信息、数字对得上
3. 备注字段带密码记忆法示例（前几位…后几位）与解释

用法：python tools/groups-shared-check.py   （需本地服务在 :8772）
"""
import sys
import time

sys.path.insert(0, r"C:/Users/Administrator/.workbuddy/skills/browser-automation-cdp/scripts")
from cdp import CDPClient  # noqa: E402

BASE = "http://127.0.0.1:8772"
fail = 0

# GitHub 同时挂在两个邮箱下；淘宝只在主号；Notion 只在小号
SEED = """
JSON.stringify({
  identities: [
    {id:'i1', type:'email', value:'zhang@qq.com', label:'主号', order:0},
    {id:'i2', type:'email', value:'li@qq.com', label:'小号', order:1}
  ],
  accounts: [
    {id:'a1', name:'GitHub', domain:'github.com', category:'开发', color:'#24292f', identityIds:['i1','i2'], order:0, clock:1},
    {id:'a2', name:'淘宝', domain:'taobao.com', category:'购物', color:'#ff5000', identityIds:['i1'], order:1, clock:1},
    {id:'a3', name:'Notion', domain:'notion.so', category:'效率', color:'#000000', identityIds:['i2'], order:2, clock:1}
  ],
  deleted: {}, clock: 9
})
"""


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
	time.sleep(1.4)

	def q(js, wait=0.4):
		c.evaluate(js)
		time.sleep(wait)

	def val(js):
		return c.evaluate(js).get("value")

	q("localStorage.clear()", 0.2)
	q("localStorage.setItem('ledger.v1', %s)" % SEED.strip(), 0.2)
	c.navigate(BASE + "/index.html", timeout=30)
	time.sleep(1.4)

	# ---------- 1. 目录补充 ----------
	total = val("window.SiteCatalog.PRESETS.length")
	check("目录扩到 600 条以上", total >= 600, total)
	names = val("window.SiteCatalog.PRESETS.map(p=>p[0])")
	for want in ("QQ邮箱", "163邮箱", "瑞幸咖啡", "中国国航", "问卷星", "浙里办", "王者荣耀", "中国知网", "皮皮虾", "京东白条"):
		check("目录里有「%s」" % want, want in names)
	dup = val("(()=>{const n=window.SiteCatalog.PRESETS.map(p=>p[0]);return n.length-new Set(n).size})()")
	check("名称不重复", dup == 0, dup)
	dom = val("(()=>{const d=window.SiteCatalog.PRESETS.map(p=>p[1]).filter(Boolean);return d.length-new Set(d).size})()")
	check("域名不重复", dom == 0, dom)

	# ---------- 2. 按身份视图去重 ----------
	q("document.querySelector('.tab[data-tab=groups]').click()", 0.6)
	cards = val("document.querySelectorAll('.group-card').length")
	check("两个身份两张卡", cards == 2, cards)

	# GitHub 完整行只应出现一次（另一处是折叠引用，不在 DOM 里）
	full_rows = val("""[...document.querySelectorAll('.group-card .group-body > .site-row')]
	    .map(r=>r.querySelector('.site-name').textContent.trim())""")
	# 注意 list.count 是精确匹配，site-name 里还带着分类标签，要用子串判断
	check("完整行里 GitHub 只出现一次", sum("GitHub" in x for x in full_rows) == 1, full_rows)
	check("主号独占的淘宝照常显示", any("淘宝" in x for x in full_rows), full_rows)
	check("小号独占的 Notion 照常显示", any("Notion" in x for x in full_rows), full_rows)

	toggles = val("document.querySelectorAll('[data-shared-toggle]').length")
	check("出现一行共用引用", toggles == 1, toggles)
	text = val("(document.querySelector('[data-shared-toggle]')||{}).innerText||''")
	check("引用写出了条数与站名", "1 个" in text and "GitHub" in text, text.replace("\n", " "))

	# 计数仍然是真实总数（含共用），不能因为折叠就对不上
	counts = val("[...document.querySelectorAll('.group-count')].map(e=>e.innerText)")
	check("卡片计数是真实总数", counts == ["2", "2"], counts)

	# 展开后信息不丢
	q("document.querySelector('[data-shared-toggle]').click()", 0.5)
	expanded = val("""[...document.querySelectorAll('.shared-body .site-row')]
	    .map(r=>r.querySelector('.site-name').textContent.trim())""")
	check("展开后能看见共用的 GitHub", any("GitHub" in x for x in expanded), expanded)
	check("展开状态可再收起", val("document.querySelectorAll('.group-shared.open').length") == 1)
	q("document.querySelector('[data-shared-toggle]').click()", 0.5)
	check("收起后共用行不再铺开", val("document.querySelectorAll('.shared-body .site-row').length") == 0)

	# 站点页不受影响：同一站还是只有一条
	q("document.querySelector('.tab[data-tab=sites]').click()", 0.6)
	check("站点页仍然只有 3 条（不因共用重复）",
	      val("document.querySelectorAll('#siteList .site-row').length") == 3)

	# ---------- 3. 备注的密码记忆法示例 ----------
	q("(()=>{const r=[...document.querySelectorAll('#siteList .site-row')].find(x=>x.innerText.includes('GitHub'));r.querySelector('[data-edit-acc]').click()})()", 0.6)
	ph = val("document.querySelector('#aNotes').getAttribute('placeholder')")
	check("备注 placeholder 带密码记忆示例", "密码" in ph and "…" in ph, ph)
	check("示例示范了前几位后几位", "前 2 后 2" in ph or "前 3 后 3" in ph, ph)
	hint = val("(()=>{const t=document.querySelector('#aNotes').parentElement.querySelector('.hint');return t?t.innerText:''})()")
	check("备注下面有解释", "不用记完整密码" in hint, hint)
	check("解释说明中间省略", "省略" in hint, hint)
	# 有值时 placeholder 不盖住真实备注
	q("document.querySelector('#aNotes').value='密码 Ab…yz'", 0.2)
	check("已有备注能正常写入", val("document.querySelector('#aNotes').value") == "密码 Ab…yz")

	# 单站时不再重复显示站名（标题里已经有「编辑网站账号」，字段上方再写一遍 GitHub 很啰嗦）
	labels = val("""[...document.querySelectorAll('[data-handle]')].map(i=>{
	    const l=i.parentElement.querySelector('label'); return l?l.innerText:'(无标签)';})""")
	check("单站时账号名不再重复站名", labels == ["(无标签)"], labels)
	check("账号名输入框带占位说明",
	      "可留空" in (val("document.querySelector('[data-handle]').placeholder") or ""),
	      val("document.querySelector('[data-handle]').placeholder"))

	print()
	print("全部通过" if fail == 0 else "%d 项未通过" % fail)
	return 0 if fail == 0 else 1


if __name__ == "__main__":
	sys.exit(main())
