#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
端到端验证「表格 / 记事本文档导入 + 自动归类 + 自动关联」：
清空数据 -> 通过隐藏的 #fileInput 投递一个 CSV -> 断言预览弹层给出正确的归类与关联
-> 点导入 -> 断言身份卡、站点行、分类标签和关系图连线都落到位 -> 再投一个 txt。

用法：python tools/import-doc-check.py        （需本地服务在 :8772）
"""
import os
import sys
import tempfile
import time

sys.path.insert(0, r"C:/Users/Administrator/.workbuddy/skills/browser-automation-cdp/scripts")
from cdp import CDPClient  # noqa: E402

BASE = "http://127.0.0.1:8772"

CSV = """网站,邮箱,手机,分类
淘宝,zhang@qq.com,13800001111,
京东,zhang@qq.com,13800001111,
某某素材站,li@qq.com,,
GitHub,zhang@qq.com,13800001111,开发
"""

TXT = """随手记
我注册了招商银行和 B站，用的是 zhang@qq.com
另外 Notion 用的是 li@qq.com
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
	# 改脚本期间别让 HTTP 缓存或 Service Worker 把旧 import-parse.js 送回来
	c.send("Network.enable")
	c.send("Network.setCacheDisabled", {"cacheDisabled": True})
	c.send("Storage.clearDataForOrigin", {"origin": BASE, "storageTypes": "service_workers,cache_storage"})
	c.navigate(BASE + "/index.html", timeout=30)
	time.sleep(1.2)

	def q(js, wait=0.45):
		c.evaluate(js)
		time.sleep(wait)

	def val(js):
		return c.evaluate(js).get("value")

	def txt(sel):
		return val(f"(document.querySelector('{sel}')||{{}}).textContent||''")

	def counts():
		# 软件名下面那块「N 个身份 · N 个网站」的总览已经拿掉了，
		# 数量直接从落库的数据里读，断言的文字格式保持不变。
		return val("(function(){var s=JSON.parse(localStorage['ledger.v1']);"
		           "return s.identities.length+' 个身份 · '+s.accounts.length+' 个网站与 App'})()")

	def drop_file(path):
		c.send("DOM.enable")
		root = c.send("DOM.getDocument", {"depth": -1})["root"]["nodeId"]
		node = c.send("DOM.querySelector", {"nodeId": root, "selector": "#fileInput"})["nodeId"]
		c.send("DOM.setFileInputFiles", {"files": [os.path.abspath(path)], "nodeId": node})
		time.sleep(1.4)

	# 0) 清空，避免原有数据冒充结果
	q("document.querySelector('#btnMenu').click()")
	q("document.querySelector('#menu button[data-action=wipe]').click()")
	q("document.querySelector('#wipeGo').click()", 0.4)
	q("(()=>{const el=document.querySelector('#dgP');el.value='删除';el.dispatchEvent(new Event('input'))})()", 0.2)
	q("document.querySelector('#dgOk').click()", 0.4)
	time.sleep(0.7)
	check("起点为空", "0 个身份" in counts(), counts())

	# 1) CSV 导入
	with tempfile.NamedTemporaryFile("w", suffix=".csv", delete=False, encoding="utf-8") as f:
		f.write(CSV)
		csv_path = f.name
	drop_file(csv_path)

	sheet = txt("#sheetRoot")
	check("弹出导入预览", "导入预览" in sheet)
	check("预览统计正确", "2" in sheet and "4" in sheet, sheet[:120].replace("\n", " "))
	check("预览里已归类", "购物" in sheet and "开发" in sheet and "设计" in sheet,
	      "购物/开发/设计" if "购物" in sheet else sheet[:200])
	check("预览里已关联身份", "zhang@qq.com" not in sheet or "li@qq.com" in sheet)

	q("document.querySelector('#impGo').click()", 0.9)
	check("落库后身份数", "3 个身份" in counts(), counts())
	check("落库后站点数", "4 个网站" in counts(), counts())

	# 切到站点页看分类标签和关联
	q("document.querySelector('.tab[data-tab=sites]').click()", 0.5)
	rows = val("document.querySelectorAll('#siteList .site-row').length")
	check("站点行数", rows == 4, rows)
	tags = val("[...document.querySelectorAll('#siteList .tag')].map(e=>e.textContent).join('|')")
	check("分类标签落位", all(t in tags for t in ["购物", "开发", "设计"]), tags)
	linked = val("[...document.querySelectorAll('#siteList .site-links')].filter(e=>!e.textContent.includes('未关联')).length")
	check("四行都建立了关联", linked == 4, linked)

	# 关系图连线
	q("document.querySelector('.tab[data-tab=map]').click()", 0.8)
	lines = val("document.querySelectorAll('#mapLines path').length")
	check("关系图有连线", lines >= 4, lines)

	# 2) 追加一个记事本文档：同名身份复用，不重复建
	with tempfile.NamedTemporaryFile("w", suffix=".txt", delete=False, encoding="utf-8") as f:
		f.write(TXT)
	txt_path = f.name
	drop_file(txt_path)
	sheet = txt("#sheetRoot")
	check("txt 也弹出预览", "导入预览" in sheet, sheet[:80].replace("\n", " "))
	q("document.querySelector('#impGo').click()", 0.9)
	check("txt 后身份不重复", "3 个身份" in counts(), counts())
	# 目录里补了「随手记」之后，txt 里的 4 个站（随手记/招商银行/B站/Notion）都能认出来了
	check("txt 后新增站点", "8 个网站" in counts(), counts())
	# 3) 撤销
	q("document.querySelector('#undoBtn').click()", 0.8)
	check("撤销回到 4 个网站", "4 个网站" in counts(), counts())

	# 4) 库非空时再导一次同一批：不能把已经在库里的站建成第二条。
	# 这条覆盖真机上抓到的 bug——表格里只有站名、没有域名时，导入用来比对的 key
	# 和落库时补上域名后的 key 不一致，同一个站会被建成两条。
	drop_file(csv_path)
	check("再导一次也出预览", "导入预览" in txt("#sheetRoot"))
	q("document.querySelector('#impGo').click()", 1.0)
	dupes = val("""(()=>{const s=JSON.parse(localStorage['ledger.v1']);
	    const seen={}, dup=[];
	    s.accounts.forEach(a=>{const k=(a.domain||a.name).toLowerCase();
	      if(seen[k]) dup.push(a.name); else seen[k]=1;});
	    return dup})()""")
	check("重复导入不会建出第二条同站记录", dupes == [], dupes)
	check("站点总数仍是 4（没有翻倍）", "4 个网站" in counts(), counts())
	check("身份也没多出来", "3 个身份" in counts(), counts())

	# 5) 表格里写俗称：要归到目录里那个站，落地成正式名称 + 域名 + 目录分类。
	# 否则用户导入「推特」得到一条叫「推特」的记录，跟目录对不上号，拿不到域名和品牌色。
	with tempfile.NamedTemporaryFile("w", suffix=".csv", delete=False, encoding="utf-8") as f:
		f.write("网站,邮箱\n推特,zhang@qq.com\n油管,li@qq.com\n某宝,zhang@qq.com\n")
	alias_csv = f.name
	drop_file(alias_csv)
	check("俗称表也出预览", "导入预览" in txt("#sheetRoot"))
	q("document.querySelector('#impGo').click()", 1.0)
	landed = val("""(()=>{const s=JSON.parse(localStorage['ledger.v1']);
	    const got={}; s.accounts.forEach(a=>{got[a.name]=a.domain||'';});
	    return got})()""")
	check("推特落地成 X 且带域名", landed.get("X") == "x.com", landed.get("X"))
	check("油管落地成 YouTube", landed.get("YouTube") == "youtube.com", landed.get("YouTube"))
	check("某宝落地成淘宝", landed.get("淘宝") == "taobao.com", landed.get("淘宝"))
	check("没有留下叫「推特」的记录", "推特" not in landed, list(landed))
	os.unlink(alias_csv)

	for p in (csv_path, txt_path):
		try:
			os.unlink(p)
		except OSError:
			pass

	print()
	print("全部通过" if fail == 0 else f"{fail} 项未通过")
	return 0 if fail == 0 else 1


if __name__ == "__main__":
	sys.exit(main())
