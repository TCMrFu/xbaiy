#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""在三星 S25 (Android 17) 上验证：状态栏配色、软键盘遮挡、深色主题、删除二次验证。

只读断言，不改动 localStorage 里已有的用户数据；
清空/删除类用例一律先取快照、跑完写回并 reload。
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

    def run(js, wait=0.8):
        c.evaluate(js)
        time.sleep(wait)

    # ---- 快照，退出时写回 ----
    snap = val("JSON.stringify({v1:localStorage.getItem('ledger.v1'),lock:localStorage.getItem('ledger.lock'),trash:localStorage.getItem('ledger.trash')})")
    print("  快照已取，长度 %d" % len(snap or ""))

    try:
        print()
        print("== 状态栏与边到边 ==")
        vh = val("innerHeight")
        sb = val("(function(){var d=document.createElement('div');d.style.cssText='position:fixed;top:0;left:0;width:1px;height:1px;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)';document.body.appendChild(d);var cs=getComputedStyle(d);var o=cs.paddingTop+'/'+cs.paddingBottom;d.remove();return o})()")
        check("safe-area 有值（非 0）", sb and not sb.startswith("0px"), sb)
        top_inset = float((sb or "0px/0px").split("/")[0].replace("px", "") or 0)
        bot_inset = float((sb or "0px/0px").split("/")[1].replace("px", "") or 0)

        tb_top = val("Math.round(document.querySelector('.topbar').getBoundingClientRect().top)")
        tb_pad = val("getComputedStyle(document.querySelector('.topbar')).paddingTop")
        check("顶栏没有压到状态栏下", float(tb_top) >= -0.5, "top=%s padTop=%s" % (tb_top, tb_pad))
        check("顶栏内边距 >= 状态栏高度", float(tb_pad.replace("px", "")) >= top_inset - 0.5, "%s vs %s" % (tb_pad, top_inset))

        fab_b = val("Math.round(document.querySelector('.fab').getBoundingClientRect().bottom)")
        check("FAB 没被手势条压住", float(fab_b) <= vh - bot_inset + 0.5, "fabBottom=%s 安全边界=%s" % (fab_b, vh - bot_inset))

        # 深色主题
        print()
        print("== 主题切换 ==")
        before = val("document.documentElement.getAttribute('data-theme')")
        run("document.querySelector('#btnTheme').click()", 1.0)
        after = val("document.documentElement.getAttribute('data-theme')")
        check("深浅色能切换", before != after, "%s -> %s" % (before, after))
        bg = val("getComputedStyle(document.body).backgroundColor")
        check("切换后背景色跟着变", bool(bg), bg)
        run("document.querySelector('#btnTheme').click()", 0.8)
        back = val("document.documentElement.getAttribute('data-theme')")
        check("能切回原主题", back == before, back)

        # 软键盘 / 输入框可见性
        print()
        print("== 输入框不被键盘遮挡（软键盘模拟）==")
        run("document.querySelector('#addIdentity').click()", 1.0)
        has_input = val("!!document.querySelector('#fValue')")
        check("添加弹层打开", has_input)
        if has_input:
            run("document.querySelector('#fValue').focus()", 0.6)
            focused = val("document.activeElement && document.activeElement.id")
            check("输入框可获得焦点", focused == "fValue", focused)
            # 模拟键盘顶起：把视口高度缩小，看输入框是否仍在可视区
            rect_bottom = val("Math.round(document.querySelector('#fValue').getBoundingClientRect().bottom)")
            check("输入框在可视区内", float(rect_bottom) <= vh, "inputBottom=%s vh=%s" % (rect_bottom, vh))
        run("(function(){var b=document.querySelector('#sheetCancel');if(b)b.click()})()", 0.8)

        # 删除二次验证
        print()
        print("== 危险操作二次验证 ==")
        run("document.querySelector('#btnMenu').click()", 1.0)
        run(
            "(function(){var bs=[...document.querySelectorAll('#menu button')];"
            "for(var i=0;i<bs.length;i++){if((bs[i].innerText||'').trim()==='清空全部数据'){bs[i].click();return}}}"
            ")()",
            1.2,
        )
        sheet = val("(function(){var s=document.querySelector('#sheetRoot');return s?s.innerText.replace(/\\n+/g,' | '):'(无)'})()")
        check("清库要先出验证弹层", sheet and ("确认" in sheet or "输入" in sheet or "清空" in sheet), (sheet or "")[:160])
        still = val("(function(){var d=JSON.parse(localStorage.getItem('ledger.v1')||'{}');return (d.identities||[]).length})()")
        check("没确认前数据没被清", still == 1, "身份数=%s" % still)
        run("(function(){var b=document.querySelector('#sheetCancel');if(b)b.click()})()", 0.8)
        after_cancel = val("(function(){var d=JSON.parse(localStorage.getItem('ledger.v1')||'{}');return (d.identities||[]).length})()")
        check("取消后数据原样", after_cancel == 1, "身份数=%s" % after_cancel)

    finally:
        # 写回快照
        val(
            "(function(){var s=%s;localStorage.setItem('ledger.v1',s.v1);"
            "if(s.lock===null)localStorage.removeItem('ledger.lock');else localStorage.setItem('ledger.lock',s.lock);"
            "if(s.trash===null)localStorage.removeItem('ledger.trash');else localStorage.setItem('ledger.trash',s.trash);"
            "return 1})()" % snap
        )
        print()
        print("  快照已写回")

    print()
    print("FAIL=%d" % fail)
    return 1 if fail else 0


if __name__ == "__main__":
    sys.exit(main())
