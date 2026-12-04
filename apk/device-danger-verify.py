#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
真机验证「清空回收站 / 清空全部数据」的二次验证：
  1) 点「确认清空」不该直接清库，必须先出验证弹层
  2) 确认词不对时按钮不可点
  3) 取消后数据原样保留
  4) 输对确认词才真的清
  5) 开了应用锁后，清库要验 PIN；PIN 错不清，PIN 对才清
  6) 清库把回收站一起清掉

计数一律读 DOM（#kindSeg 的身份数与 #siteList 的行数）：开了应用锁后 localStorage
里是密文，解析不出条目数。

用法：python apk/device-danger-verify.py   （需已 adb forward tcp:9333）
"""
import sys
import time

sys.path.insert(0, r"C:/Users/Administrator/.workbuddy/skills/browser-automation-cdp/scripts")
from cdp import CDPClient  # noqa: E402

PORT = 9333
fail = 0


def check(name, ok, detail=""):
	global fail
	print(("  ok   " if ok else "  FAIL ") + name + (("  -> " + str(detail)) if detail else ""))
	if not ok:
		fail += 1


def main():
	c = CDPClient(port=PORT)
	c.ensure_page()

	def q(js, wait=0.55):
		c.evaluate(js)
		time.sleep(wait)

	def val(js):
		return c.evaluate(js).get("value")

	def text(sel):
		return val(f"(document.querySelector('{sel}')||{{}}).innerText||''")

	COUNT_JS = ("(function(){"
	            "var ids=[...document.querySelectorAll('#kindSeg button')]"
	            ".reduce(function(n,b){var m=(b.innerText||'').match(/(\\d+)/);return n+(m?parseInt(m[1],10):0)},0);"
	            "var acc=document.querySelectorAll('#siteList .site-row').length;"
	            "return ids+'/'+acc})()")

	def counts():
		return val(COUNT_JS)

	def trashN():
		v = val("(function(){try{return JSON.parse(localStorage.getItem('ledger.trash')||'[]').length}catch(e){return -1}})()")
		return v

	def go(tab):
		q("document.querySelector('.tab[data-tab=%s]').click()" % tab, 0.6)

	print("起始:", counts(), "| 回收站", trashN())

	# ---------- 造点数据：直接写库，避开导入链路 ----------
	q("""(()=>{
	  var s = {v:1, clock:9, deleted:{}, identities:[
	    {id:'t-id1', type:'email', value:'main@example.com', label:'主力', order:0, clock:1, updatedAt:Date.now()},
	    {id:'t-id2', type:'phone', value:'13800138000', label:'常用', order:0, clock:2, updatedAt:Date.now()}
	  ], accounts:[
	    {id:'t-a1', name:'GitHub', domain:'github.com', category:'开发', color:'#24292f', handle:'octocat', identityIds:['t-id1'], notes:'主力账号', order:0, clock:3, updatedAt:Date.now()},
	    {id:'t-a2', name:'淘宝', domain:'taobao.com', category:'购物', color:'#ff5000', handle:'', identityIds:['t-id1','t-id2'], notes:'', order:1, clock:4, updatedAt:Date.now()},
	    {id:'t-a3', name:'Notion', domain:'notion.so', category:'效率', color:'#000000', handle:'', identityIds:['t-id1'], notes:'团队空间', order:2, clock:5, updatedAt:Date.now()}
	  ]};
	  localStorage.removeItem('ledger.lock');
	  localStorage.removeItem('ledger.lock.fail');
	  localStorage.removeItem('ledger.trash');
	  localStorage.removeItem('ledger.mask');
	  localStorage.setItem('ledger.v1', JSON.stringify(s));
	  location.reload();
	})()""", 2.6)
	check("造数成功：2 个身份 3 个站", counts() == "2/3", counts())

	# ---------- 1) 清空全部数据要先验证 ----------
	q("document.querySelector('#btnMenu').click()", 0.4)
	q("document.querySelector('#menu button[data-action=wipe]').click()", 0.6)
	q("document.querySelector('#wipeGo').click()", 0.7)
	check("点确认清空先出验证", "确认操作" in text("#sheetRoot"), text("#sheetRoot")[:46].replace("\n", " "))
	check("没输词时按钮不可点", val("document.querySelector('#dgOk').disabled") is True)
	check("提示报了将删多少", "2 个身份" in text("#sheetRoot") and "3 个网站" in text("#sheetRoot"),
	      text("#sheetRoot")[:70].replace("\n", " "))
	q("(()=>{var el=document.querySelector('#dgP');el.value='清';el.dispatchEvent(new Event('input'))})()", 0.3)
	check("词不对按钮仍不可点", val("document.querySelector('#dgOk').disabled") is True)
	q("(()=>{var el=document.querySelector('#dgP');el.value='删除';el.dispatchEvent(new Event('input'))})()", 0.3)
	check("词对了按钮亮起", val("document.querySelector('#dgOk').disabled") is False)
	q("document.querySelector('#sheetCancel').click()", 0.7)
	check("取消后数据没动", counts() == "2/3", counts())
	check("取消后面板收起", val("document.querySelector('#sheetRoot').children.length") == 0)

	# ---------- 2) 删一条进回收站，再验清空回收站 ----------
	go("sites")
	q("(()=>{var r=[...document.querySelectorAll('#siteList .site-row')].filter(function(x){return x.innerText.indexOf('Notion')>=0})[0];r.querySelector('[data-edit-acc]').click()})()", 0.8)
	q("document.querySelector('#aDelete').click()", 1.1)
	check("删一条后剩 2 个站", counts() == "2/2", counts())
	check("回收站里有 1 条", trashN() == 1, trashN())

	q("document.querySelector('#btnMenu').click()", 0.4)
	q("document.querySelector('#menu button[data-action=trash]').click()", 0.7)
	check("回收站面板打开", "Notion" in text("#sheetRoot"), text("#sheetRoot")[:60].replace("\n", " "))
	q("document.querySelector('#trashEmpty').click()", 0.7)
	check("清空回收站先出验证", "确认操作" in text("#sheetRoot"), text("#sheetRoot")[:46].replace("\n", " "))
	lbl = val("(document.querySelector('#sheetRoot .field label')||{}).innerText||''")
	check("回收站要打「清空」", "清空" in lbl, lbl)
	q("document.querySelector('#sheetCancel').click()", 0.8)
	check("取消后回到回收站且条目还在", "Notion" in text("#sheetRoot"), text("#sheetRoot")[:60].replace("\n", " "))
	check("取消后回收站没被清", trashN() == 1, trashN())
	q("document.querySelector('#trashEmpty').click()", 0.7)
	q("(()=>{var el=document.querySelector('#dgP');el.value='清空';el.dispatchEvent(new Event('input'))})()", 0.3)
	q("document.querySelector('#dgOk').click()", 1.1)
	check("确认后回收站清空", trashN() == 0, trashN())
	check("清空回收站不影响站点", counts() == "2/2", counts())
	q("document.querySelector('#btnMenu').click()", 0.4)
	check("角标随之消失", val("(document.querySelector('#trashN')||{}).hidden") is True)
	q("document.body.click()", 0.4)

	# ---------- 3) 开应用锁后，清库要验 PIN ----------
	q("document.querySelector('#btnMenu').click()", 0.4)
	q("document.querySelector('#menu button[data-action=lock]').click()", 0.7)
	q("(()=>{document.querySelector('#lockP1').value='246896';document.querySelector('#lockP2').value='246896'})()", 0.3)
	q("document.querySelector('#lockSet').click()", 2.2)
	check("应用锁已开启", val("!!JSON.parse(localStorage.getItem('ledger.lock')||'null')") is True)
	check("账本已加密落库", "ledgerEncrypted" in (val("localStorage.getItem('ledger.v1')") or ""),
	      (val("localStorage.getItem('ledger.v1')") or "")[:36])

	q("document.querySelector('#btnMenu').click()", 0.4)
	q("document.querySelector('#menu button[data-action=wipe]').click()", 0.7)
	q("document.querySelector('#wipeGo').click()", 0.9)
	check("开锁后验证要点 PIN", "PIN" in text("#sheetRoot"), text("#sheetRoot")[:60].replace("\n", " "))
	check("PIN 框是密码框", val("(document.querySelector('#dgP')||{}).type") == "password",
	      val("(document.querySelector('#dgP')||{}).type"))
	q("(()=>{var el=document.querySelector('#dgP');el.value='0000';el.dispatchEvent(new Event('input'))})()", 0.2)
	q("document.querySelector('#dgOk').click()", 1.8)
	check("PIN 错时不清库", counts() == "2/2", counts())
	check("PIN 错后面板留着", "确认操作" in text("#sheetRoot"))
	check("PIN 错给了提示", "错误" in text("#toast"), text("#toast"))

	q("(()=>{var el=document.querySelector('#dgP');el.value='246896';el.dispatchEvent(new Event('input'))})()", 0.2)
	q("document.querySelector('#dgOk').click()", 2.4)
	check("PIN 对了才清库", counts() == "0/0", counts())
	check("清库一并解掉应用锁", val("localStorage.getItem('ledger.lock')") is None)
	check("清库一并清掉回收站", trashN() == 0, trashN())

	print()
	print("全部通过" if fail == 0 else "%d 项未通过" % fail)
	return 0 if fail == 0 else 1


if __name__ == "__main__":
	sys.exit(main())
