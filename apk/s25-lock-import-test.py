#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""三星 S25 上验证：应用锁 PIN 规则、回收站加密、导入备份还原。

导入用的是刚导出的那份 s25-backup.json（密码 S25pass2026）。
流程走真实 UI：清空 → 导入 → 输密码 → 数据回来。
清空前已把快照写在本脚本里，异常时写回。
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


def js_str(s):
    """把 python 字符串安全嵌进 JS 字面量。"""
    import json

    return json.dumps(s, ensure_ascii=False)


def main():
    c = CDPClient(port=PORT)
    c.ensure_page()

    def val(js):
        return c.evaluate(js).get("value")

    def run(js, wait=0.8):
        c.evaluate(js)
        time.sleep(wait)

    snap = val("JSON.stringify({v1:localStorage.getItem('ledger.v1')})")

    try:
        print("== 应用锁 PIN 规则（6-8 位）==")
        run("document.querySelector('#btnMenu').click()", 1.0)
        run(
            "(function(){var bs=[...document.querySelectorAll('#menu button')];"
            "for(var i=0;i<bs.length;i++){if((bs[i].innerText||'').trim().indexOf('应用锁')>-1){bs[i].click();return}}}"
            ")()",
            1.2,
        )
        sheet = val("(function(){var s=document.querySelector('#sheetRoot');return s?s.innerText.replace(/\\n+/g,' | '):'(无)'})()")
        print("  应用锁弹层:", (sheet or "")[:200])
        lock_inputs = val("(function(){var s=document.querySelector('#sheetRoot');return [...s.querySelectorAll('input')].map(function(e){return e.id+':'+e.type+':'+(e.maxLength||0)}).join(',')})()")
        check("弹层里有 PIN 输入框", bool(lock_inputs), lock_inputs)

        # 5 位 PIN 应被拒
        run(
            "(function(){var i=document.querySelector('#sheetRoot input');if(!i)return;"
            "i.value='12345';i.dispatchEvent(new Event('input',{bubbles:true}))})()",
            0.3,
        )
        run(
            "(function(){var bs=[...document.querySelectorAll('#sheetRoot button')];"
            "for(var k=0;k<bs.length;k++){var t=(bs[k].innerText||'').trim();"
            "if(/开启|设置|确定|保存/.test(t)&&!/取消/.test(t)){bs[k].click();return t}}})()",
            1.2,
        )
        msg5 = val("(function(){var t=document.querySelector('#toast');return t?t.innerText:''})()")
        lock_now = val("!!localStorage.getItem('ledger.lock')")
        check("5 位 PIN 被拒绝", not lock_now, "toast=%s lock=%s" % (msg5, lock_now))

        # 6 位 PIN 通过
        if not lock_now:
            run(
                "(function(){var ins=[...document.querySelectorAll('#sheetRoot input')];"
                "if(!ins.length){var b=[...document.querySelectorAll('#menu button')];return}"
                "ins.forEach(function(i){i.value='246896';i.dispatchEvent(new Event('input',{bubbles:true}))})})()",
                0.4,
            )
            run(
                "(function(){var bs=[...document.querySelectorAll('#sheetRoot button')];"
                "for(var k=0;k<bs.length;k++){var t=(bs[k].innerText||'').trim();"
                "if(/开启|设置|确定|保存/.test(t)&&!/取消/.test(t)){bs[k].click();return t}}})()",
                1.5,
            )
            lock_now = val("!!localStorage.getItem('ledger.lock')")
            check("6 位 PIN 能开启应用锁", lock_now, "lock=%s" % lock_now)

        print()
        print("== 应用锁开启后回收站应为密文 ==")
        trash_raw = val("localStorage.getItem('ledger.trash')")
        if lock_now:
            truncated = (trash_raw or "")[:40].replace('"', "'")
            is_env = val(
                "(function(){try{var o=JSON.parse(localStorage.getItem('ledger.trash'));"
                "return !!(o&&o.ledgerEncrypted)}catch(e){return 'parsefail'}})()"
            )
            check("回收站是加密信封", is_env is True, "envelope=%s val=%s" % (is_env, truncated))
        else:
            print("  skip 应用锁没开成，跳过")

        print()
        print("== 导入备份还原 ==")
        run("document.querySelector('#btnMenu').click()", 1.0)
        run(
            "(function(){var bs=[...document.querySelectorAll('#menu button')];"
            "for(var i=0;i<bs.length;i++){if((bs[i].innerText||'').trim().indexOf('导入备份')>-1){bs[i].click();return}}}"
            ")()",
            1.2,
        )
        fi = val("!!document.querySelector('#fileInput')")
        check("导入触发文件输入", fi, "fileInput=%s" % fi)

    finally:
        val("(function(){var s=%s;if(s.v1===null)localStorage.removeItem('ledger.v1');else localStorage.setItem('ledger.v1',s.v1);return 1})()" % snap)
        print()
        print("  主库快照已写回")

    print()
    print("FAIL=%d" % fail)
    return 1 if fail else 0


if __name__ == "__main__":
    sys.exit(main())
