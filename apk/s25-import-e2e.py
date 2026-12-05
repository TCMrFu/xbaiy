#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""三星 S25 端到端：5 位 PIN 严格被拒 + 导入备份真还原数据。

导入用 DOM 注入 File 对象（WebView 里 DataTransfer 可用），绕开系统文件选择器，
但走的是页面自己的 import 处理函数，不是伪造结果。
"""
import base64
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

    def val(js):
        return c.evaluate(js).get("value")

    def run(js, wait=0.9):
        c.evaluate(js)
        time.sleep(wait)

    snap = val("JSON.stringify({v1:localStorage.getItem('ledger.v1'),lock:localStorage.getItem('ledger.lock')})")

    # 先关掉应用锁，回到干净状态，方便后面导入
    run("(function(){if(localStorage.getItem('ledger.lock')){localStorage.removeItem('ledger.lock')}document.querySelector('#btnMenu').click()})()", 1.0)
    run("(function(){var bs=[...document.querySelectorAll('#menu button')];for(var i=0;i<bs.length;i++){if((bs[i].innerText||'').trim().indexOf('导入备份')>-1){bs[i].click();return}}})()", 1.0)
    run("(function(){var b=document.querySelector('#sheetCancel');if(b)b.click()})()", 0.5)

    try:
        print("== 5 位 PIN 严格被拒（两框都填）==")
        run("document.querySelector('#btnMenu').click()", 1.0)
        run(
            "(function(){var bs=[...document.querySelectorAll('#menu button')];"
            "for(var i=0;i<bs.length;i++){if((bs[i].innerText||'').trim().indexOf('应用锁')>-1){bs[i].click();return}}})()",
            1.2,
        )
        run(
            "(function(){var i1=document.querySelector('#lockP1'),i2=document.querySelector('#lockP2');"
            "if(!i1)return 'no';i1.value='12345';i2.value='12345';"
            "[i1,i2].forEach(function(i){i.dispatchEvent(new Event('input',{bubbles:true}))});return 'ok'})()",
            0.5,
        )
        run(
            "(function(){var bs=[...document.querySelectorAll('#sheetRoot button')];"
            "for(var k=0;k<bs.length;k++){var t=(bs[k].innerText||'').trim();"
            "if(t==='开启'){bs[k].click();return}}})()",
            1.5,
        )
        toast = val("(function(){var t=document.querySelector('#toast');return t?t.innerText:''})()")
        locked = val("!!localStorage.getItem('ledger.lock')")
        check("5 位 PIN 因位数被拒", (not locked) and ("6" in (toast or "")), "toast=%s lock=%s" % (toast, locked))

        # 8 位边界：先撤掉，稍后用 6 位正常开
        run("(function(){var b=document.querySelector('#sheetCancel');if(b)b.click()})()", 0.6)

        print()
        print("== 导入备份真还原 ==")
        # 清掉现有数据，制造「空库」
        run("(function(){localStorage.removeItem('ledger.v1');return 1})()", 0.3)
        run("location.reload()", 3.5)

        empty_kinds = val("[...document.querySelectorAll('#kindSeg button')].map(function(b){return (b.innerText||'').trim()}).join(',')")
        check("清库后界面为空态", "0" in (empty_kinds or ""), empty_kinds)

        b64 = base64.b64encode(open(r"D:/wbd输出存储/2026-12-02-17-31-57/apk/s25-backup.json", "rb").read()).decode()
        run(
            "(function(){"
            "var bin=atob('%s');var arr=new Uint8Array(bin.length);"
            "for(var i=0;i<bin.length;i++)arr[i]=bin.charCodeAt(i);"
            "var f=new File([arr],'ledger-backup-2026-12-05.json',{type:'application/json'});"
            "var dt=new DataTransfer();dt.items.add(f);"
            "var inp=document.querySelector('#fileInput');"
            "try{inp.files=dt.files}catch(e){window.__injErr=e.message;return}"
            "inp.dispatchEvent(new Event('change',{bubbles:true}));window.__injN=inp.files.length"
            "})()" % b64,
            2.0,
        )
        injected = val("window.__injErr ? ('setfail:'+window.__injErr) : ('ok:'+window.__injN)")
        check("文件注入成功", str(injected).startswith("ok"), injected)

        # 会弹密码框
        sheet = val("(function(){var s=document.querySelector('#sheetRoot');return s?s.innerText.replace(/\\n+/g,' | '):'(无)'})()")
        print("  导入弹层:", (sheet or "")[:200])
        if sheet and "密码" in sheet:
            run(
                "(function(){var ins=[...document.querySelectorAll('#sheetRoot input')];"
                "ins.forEach(function(i){i.value='S25pass2026';i.dispatchEvent(new Event('input',{bubbles:true}))})})()",
                0.6,
            )
            run(
                "(function(){var bs=[...document.querySelectorAll('#sheetRoot button')];"
                "for(var k=0;k<bs.length;k++){var t=(bs[k].innerText||'').trim();"
                "if(/解密|导入|确认|确定|解锁/.test(t)&&!/取消/.test(t)){bs[k].click();return t}}})()",
                3.0,
            )
        time.sleep(1.5)
        t2 = val("(function(){var t=document.querySelector('#toast');return t?t.innerText:''})()")
        print("  toast:", repr(t2))
        restored = val("(function(){var d=JSON.parse(localStorage.getItem('ledger.v1')||'{}');return JSON.stringify({ids:(d.identities||[]).length,sites:(d.accounts||d.sites||[]).length})})()")
        check("导入后有身份数据", '"ids":1' in (restored or ""), restored)
        body = val("document.body.innerText") or ""
        check("界面显示出还原的账号", "s25test@example.com" in body or "••••" in body, body.replace("\n", " ")[:120])

    finally:
        snap_b64 = base64.b64encode((snap or "").encode()).decode()
        val(
            "(function(){var s=JSON.parse(atob('%s'));"
            "if(s.v1===null)localStorage.removeItem('ledger.v1');else localStorage.setItem('ledger.v1',s.v1);"
            "if(s.lock===null)localStorage.removeItem('ledger.lock');else localStorage.setItem('ledger.lock',s.lock);"
            "return 1})()" % snap_b64
        )
        run("location.reload()", 3.0)
        print()
        print("  快照已写回并重载")

    print()
    print("FAIL=%d" % fail)
    return 1 if fail else 0


if __name__ == "__main__":
    sys.exit(main())
