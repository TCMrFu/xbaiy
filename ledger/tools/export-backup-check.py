#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
走完整 UI 流程导出一份加密备份：载入示例数据 -> 菜单 -> 导出加密备份 -> 填密码 -> 生成。
产物落在 tools/backup-out/，用于验证导出链路和检查文件格式。

用法：python tools/export-backup-check.py
前置：本地 8772 端口有一个 Cache-Control: no-store 的静态服务（serve-inspect.py）。
"""
import glob
import json
import os
import sys
import time

sys.path.insert(0, r"C:/Users/Administrator/.workbuddy/skills/browser-automation-cdp/scripts")
from cdp import CDPClient  # noqa: E402

BASE = "http://127.0.0.1:8772"
HERE = os.path.dirname(os.path.abspath(__file__))
DL = os.path.join(HERE, "backup-out")
PWD = "backup123"

os.makedirs(DL, exist_ok=True)
for old in glob.glob(os.path.join(DL, "*.json")):
	os.remove(old)


def q(js):
	c.evaluate(js)
	time.sleep(0.45)

c = CDPClient()
c.ensure_page()
try:
	c.send("Page.setDownloadBehavior", {"behavior": "allow", "downloadPath": DL})
	print("下载目录已设置:", DL)
except Exception as e:
	print("setDownloadBehavior 失败:", e)

c.navigate(BASE + "/index.html", timeout=30)
time.sleep(1.2)

# 0) 先清空。示例数据是「保留非示例数据再追加」，库里原有条目会一起进备份，
# 导出结果的条数就随上一条用例的残留而变，导入端没法断言。
q("document.querySelector('#btnMenu').click()")
q("document.querySelector('#menu button[data-action=wipe]').click()")
q("document.querySelector('#wipeGo').click()")
q("(()=>{const el=document.querySelector('#dgP');el.value='删除';el.dispatchEvent(new Event('input'))})()")
q("document.querySelector('#dgOk').click()")
time.sleep(0.6)

# 1) 载入示例数据
q("document.querySelector('#btnMenu').click()")
q("document.querySelector('#menu button[data-action=demo]').click()")
time.sleep(1.0)
cards = c.evaluate("document.querySelectorAll('.wcard').length").get("value")
summary = c.evaluate("(function(){var s=JSON.parse(localStorage['ledger.v1']);return s.identities.length+' 个身份 · '+s.accounts.length+' 个网站与 App'})()").get("value")
print(f"示例数据: {cards} 张卡 | {summary}")

# 2) 打开导出弹层
q("document.querySelector('#btnMenu').click()")
q("document.querySelector('#menu button[data-action=export]').click()")
time.sleep(0.5)
title = c.evaluate("document.querySelector('.sheet-title')?.textContent || ''").get("value")
print("弹层标题:", title)

# 3) 填密码并生成
q(f"document.querySelector('#expP1').value='{PWD}'")
q(f"document.querySelector('#expP2').value='{PWD}'")
q("document.querySelector('#expGo').click()")
time.sleep(2.5)

files = glob.glob(os.path.join(DL, "*.json"))
if not files:
	print("没有生成文件")
	sys.exit(1)

path = max(files, key=os.path.getmtime)
raw = open(path, encoding="utf-8").read()
print()
print("=== 生成的文件 ===")
print("名称:", os.path.basename(path))
print("大小:", len(raw), "字节")
try:
	obj = json.loads(raw)
	print("顶层字段:", list(obj.keys()))
	print("是否可读明文:", "identities" in obj)
	print("密文预览:", raw[:160].replace("\n", " "))
except Exception as e:
	print("非 JSON:", e)
	print(raw[:200])
