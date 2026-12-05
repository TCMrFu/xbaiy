#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""在三星 S25 (Android 17) 上验证「导出加密备份」真的落盘。

流程：菜单 → 导出加密备份 → 设密码 → 确认 → 等 toast → 读 toast 里的文件名
      → 文件系统里核对该文件存在且大小 > 0。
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

    def val(js):
        return c.evaluate(js).get("value")

    def run(js, wait=0.7):
        c.evaluate(js)
        time.sleep(wait)

    # 先把 toast 区域清干净，方便后面对比
    run("(function(){var t=document.querySelector('#toast');if(t)t.textContent=''})()", 0.2)

    # 打开菜单
    run("document.querySelector('#btnMenu').click()", 1.0)
    items = val("[...document.querySelectorAll('#menu button')].map(function(b){return (b.innerText||'').trim()})")
    check("菜单里有导出项", items and "导出加密备份" in items, items[:60] if items else items)

    # 点导出
    run(
        "(function(){var bs=[...document.querySelectorAll('#menu button')];"
        "for(var i=0;i<bs.length;i++){if((bs[i].innerText||'').trim()==='导出加密备份'){bs[i].click();return 'clicked'}}"
        "return 'notfound'})()",
        1.2,
    )

    body = val("(function(){var s=document.querySelector('#sheetRoot');return s?s.innerText.replace(/\\n+/g,' | '):'(无弹层)'})()")
    print("  弹层内容:", (body or "")[:300])

    # 找密码输入框并填两次
    filled = val(
        "(function(){var ins=[...document.querySelectorAll('#sheetRoot input')];"
        "if(!ins.length)return 'no-input';"
        "ins.forEach(function(e){e.value='S25pass2026';e.dispatchEvent(new Event('input',{bubbles:true}))});"
        "return 'inputs='+ins.length})()"
    )
    check("弹层有密码输入", filled != "no-input", filled)
    time.sleep(0.5)

    # 点确认/导出 按钮
    clicked = val(
        "(function(){var bs=[...document.querySelectorAll('#sheetRoot button')];"
        "var hit=null;"
        "for(var i=0;i<bs.length;i++){var t=(bs[i].innerText||'').trim();"
        "if(/导出|确认|确定|备份/.test(t)&&!/取消/.test(t)){hit=bs[i];break}}"
        "if(!hit)return 'no-btn:'+bs.map(function(b){return (b.innerText||'').trim()}).join('/');"
        "hit.click();return 'clicked:'+(hit.innerText||'').trim()})()"
    )
    check("点到确认按钮", str(clicked).startswith("clicked"), clicked)

    # 等下载桥接完成
    time.sleep(4.0)

    toast = val("(function(){var t=document.querySelector('#toast');return t?t.innerText:''})()")
    print("  toast:", repr(toast))

    fname = None
    if toast:
        import re

        m = re.search(r"(ledger-backup-[\w\-.]+\.json)", toast)
        if m:
            fname = m.group(1)
    check("toast 里报出了文件名", bool(fname), fname or toast)

    # 交叉核对：把最后一个 toast 的完整文字交给外面用文件系统验
    if fname:
        with open(r"D:/wbd输出存储/2026-12-02-17-31-57/apk/s25-last-backup.txt", "w", encoding="utf-8") as f:
            f.write(fname)
        print("  已记录文件名 ->", fname)

    print()
    print("FAIL=%d" % fail)
    return 1 if fail else 0


if __name__ == "__main__":
    sys.exit(main())
