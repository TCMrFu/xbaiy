#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
端到端验证加密备份的导入：清空数据 -> 通过隐藏的 #fileInput 导入刚才导出的文件
-> 输入密码 -> 断言卡片和统计恢复。

用法：python tools/import-backup-check.py
前置：先跑 export-backup-check.py 生成文件。
"""
import glob
import os
import sys
import time

sys.path.insert(0, r"C:/Users/Administrator/.workbuddy/skills/browser-automation-cdp/scripts")
from cdp import CDPClient  # noqa: E402

BASE = "http://127.0.0.1:8772"
HERE = os.path.dirname(os.path.abspath(__file__))
DL = os.path.join(HERE, "backup-out")
PWD = "backup123"

files = glob.glob(os.path.join(DL, "*.json"))
if not files:
	sys.exit("没有备份文件，先跑 export-backup-check.py")
backup = max(files, key=os.path.getmtime)
print("待导入:", os.path.basename(backup))

c = CDPClient()
c.ensure_page()
c.navigate(BASE + "/index.html", timeout=30)
time.sleep(1.2)


def q(js, wait=0.45):
	c.evaluate(js)
	time.sleep(wait)


def num(sel):
	return c.evaluate(f"document.querySelectorAll('{sel}').length").get("value")


def txt(sel):
	return c.evaluate(f"(document.querySelector('{sel}')||{{}}).textContent||''").get("value")


def summary():
	# 软件名下面那块总览已经拿掉了，数量直接读落库的数据
	return c.evaluate(
		"(function(){var s=JSON.parse(localStorage['ledger.v1']);"
		"return s.identities.length+' 个身份 · '+s.accounts.length+' 个网站与 App'})()"
	).get("value")


# 1) 先清空，确保不是原有数据在冒充
q("document.querySelector('#btnMenu').click()")
q("document.querySelector('#menu button[data-action=wipe]').click()")
q("document.querySelector('#wipeGo').click()", 0.4)
q("(()=>{const el=document.querySelector('#dgP');el.value='删除';el.dispatchEvent(new Event('input'))})()", 0.2)
q("document.querySelector('#dgOk').click()", 0.4)
time.sleep(0.8)
print("清空后:", summary(), "| 卡片", num(".wcard"))

# 2) 通过 fileInput 导入
c.send("DOM.enable")
root = c.send("DOM.getDocument", {"depth": -1})["root"]["nodeId"]
node = c.send("DOM.querySelector", {"nodeId": root, "selector": "#fileInput"})["nodeId"]
c.send("DOM.setFileInputFiles", {"files": [os.path.abspath(backup)], "nodeId": node})
print("已投递文件，等待解锁弹层")
time.sleep(1.2)

# 3) 先试错误密码
q("const el=document.querySelector('#askP'); el.value='wrongpwd'; document.querySelector('#askOk').click()", 1.2)
print("错误密码后:", txt("#toast"), "| 卡片", num(".wcard"))

# 4) 再试正确密码
root = c.send("DOM.getDocument", {"depth": -1})["root"]["nodeId"]
node = c.send("DOM.querySelector", {"nodeId": root, "selector": "#fileInput"})["nodeId"]
c.send("DOM.setFileInputFiles", {"files": [os.path.abspath(backup)], "nodeId": node})
time.sleep(1.2)
q("document.querySelector('#askP').value='backup123'; document.querySelector('#askOk').click()", 1.5)

print("正确密码后:", summary(), "| 卡片", num(".wcard"), "| toast:", txt("#toast"))
print()
print("恢复结果:", "成功" if num(".wcard") >= 1 and "3 个身份" in summary() and "5 个网站" in summary() else "异常")
