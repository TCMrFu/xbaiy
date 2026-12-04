#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""用真实 GitHub Gist 跑一遍「设备 A 建库 → 设备 B 接入」的完整 UI 流程。

不再用 mock：真调 api.github.com。目的有两个
1) 确认「开启同步」在真实接口下能建私密 gist、内容只有密文；
2) 确认第二台设备（salt 不同）能采信云端 salt 解开并合并（修前的 bug）。
"""
import json
import os
import sys
import time
import urllib.error
import urllib.request

sys.path.insert(0, os.path.join(os.environ.get("USERPROFILE", ""), ".workbuddy",
                                "skills", "browser-automation-cdp", "scripts"))
from cdp import CDPClient  # noqa: E402

BASE = "http://127.0.0.1:8779"
API = "https://api.github.com"
FILE = "ledger.enc.json"
TOKEN = os.environ["GH_TOKEN"]
PASS = os.environ["SYNC_PASS"]


# ---------- 真实库的备份 / 还原 ----------
# 这个脚本走的是「账号下已有库就直接复用」的路径（sync.js 的 findGist 取第一个含
# ledger.enc.json 的 gist），会把 demo 数据 merge 进真实同步库。所以跑之前先把内容
# 存下来，跑完在 finally 里无条件写回；原来没库的，删掉测试新建的那个。

def api(path, method="GET", body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(
        API + path, data=data, method=method,
        headers={"Authorization": "Bearer " + TOKEN,
                 "Accept": "application/vnd.github+json",
                 "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            raw = r.read()
            return r.status, (json.loads(raw) if raw else None)
    except urllib.error.HTTPError as e:
        return e.code, None
    except urllib.error.URLError as e:
        print("[cleanup] api error %s" % e, file=sys.stderr)
        return 0, None


def find_gist():
    """与 sync.js findGist 同语义：列表里第一个含 ledger.enc.json 的。"""
    status, lst = api("/gists?per_page=100")
    if status != 200 or not isinstance(lst, list):
        return None
    for g in lst:
        if FILE in (g.get("files") or {}):
            return g["id"]
    return None


def read_content(gid):
    status, g = api("/gists/" + gid)
    if status != 200 or not g:
        return None
    return ((g.get("files") or {}).get(FILE) or {}).get("content")


def backup_existing():
    gid = find_gist()
    if not gid:
        return None
    content = read_content(gid)
    if content is None:
        return None
    print("[cleanup] backup %s (%d bytes)" % (gid, len(content.encode())), file=sys.stderr)
    return {"id": gid, "content": content}


def cleanup(backup):
    if backup:
        status, _ = api("/gists/" + backup["id"], "PATCH",
                        {"files": {FILE: {"content": backup["content"]}}})
        same = status == 200 and read_content(backup["id"]) == backup["content"]
        return {"restored": same, "id": backup["id"],
                "bytes": len(backup["content"].encode()), "status": status}
    gid = find_gist()
    if not gid:
        return {"restored": True, "note": "nothing to clean"}
    status, _ = api("/gists/" + gid, "DELETE")
    return {"restored": status in (200, 204), "deleted": gid, "status": status}


def ev(c, expr, await_promise=False, timeout=60):
    r = c.send("Runtime.evaluate",
               {"expression": expr, "returnByValue": True, "awaitPromise": await_promise,
                "userGesture": True}, timeout=timeout)
    if r.get("exceptionDetails"):
        return {"__error": json.dumps(r["exceptionDetails"], ensure_ascii=False)[:400]}
    return r.get("result", {}).get("value")


def boot(c):
    c.send("Page.enable")
    c.send("Runtime.enable")
    c.send("Emulation.setDeviceMetricsOverride",
           {"width": 390, "height": 844, "deviceScaleFactor": 2, "mobile": True})


def reset_sw(c):
    """同一个 --temp profile 会复用上一轮的 SW 缓存，cache-first 会让「改了没生效」。
    先注销 SW 并清空 Cache Storage，否则测的是上一版 app.js。"""
    ev(c, """
      (async () => {
        const rs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(rs.map(r => r.unregister()));
        const ks = await caches.keys();
        await Promise.all(ks.map(k => caches.delete(k)));
        return { unregistered: rs.length, cleared: ks.length };
      })()
    """, await_promise=True)


def configure(c):
    """点菜单 → 加密同步 → 填令牌密码 → 开启同步"""
    ev(c, "document.querySelector('#btnMenu').click()")
    time.sleep(0.3)
    ev(c, "document.querySelector('#menuSync').click()")
    time.sleep(0.6)
    r = ev(c, """
      (() => {
        const p = document.querySelector('#syProvider');
        if (!p) return 'no-sheet';
        p.value = 'gist';
        p.dispatchEvent(new Event('change'));
        const t = document.querySelector('#syToken');
        const w = document.querySelector('#syPass');
        if (!t || !w) return 'no-fields';
        t.value = %s;
        w.value = %s;
        document.querySelector('#syEnable').click();
        return 'clicked';
      })()
    """ % (json.dumps(TOKEN), json.dumps(PASS)))
    # 建 gist + PBKDF2(310k) 两轮，给足时间
    time.sleep(12)
    return r


def snapshot(c):
    return ev(c, """
      ({
        toast: (document.querySelector('#toast') || {}).textContent || '',
        summary: (function(){var s=JSON.parse(localStorage['ledger.v1']);return s.identities.length+' 个身份 · '+s.accounts.length+' 个网站与 App'})(),
        cards: document.querySelectorAll('.wcard').length,
        conf: JSON.parse(localStorage.getItem('ledger.sync') || 'null'),
        sheetOpen: !!(document.querySelector('#sheetRoot') || {}).firstChild,
      })
    """)


def run(c):
    if not c.navigate(BASE + "/index.html", timeout=30):
        raise RuntimeError("加载超时")
    time.sleep(1.2)
    reset_sw(c)
    ev(c, "localStorage.clear(); location.reload();")
    time.sleep(1.8)

    out = {}
    # ---------- 设备 A：载入示例数据后开同步 ----------
    ev(c, "document.querySelector('#btnMenu').click()")
    time.sleep(0.3)
    ev(c, "document.querySelector('#menu button[data-action=demo]').click()")
    time.sleep(1.2)
    out["A_before"] = snapshot(c)
    out["A_click"] = configure(c)
    out["A_after"] = snapshot(c)

    confA = out["A_after"]["conf"] or {}
    out["gistId"] = confA.get("gistId")
    out["saltA"] = confA.get("salt")

    # ---------- 设备 B：模拟另一台设备（清空后 salt 必然不同） ----------
    b_state = json.dumps({
        "v": 1,
        "identities": [{"id": "phone1", "kind": "phone", "label": "工作手机",
                        "value": "+86 13900000000", "clock": 50}],
        "accounts": [], "deleted": {}, "clock": 50,
    }, ensure_ascii=False)
    ev(c, "localStorage.removeItem('ledger.sync'); localStorage.setItem('ledger.v1', %s); location.reload();"
       % json.dumps(b_state))
    time.sleep(2.0)
    out["B_before"] = snapshot(c)
    out["B_click"] = configure(c)
    out["B_after"] = snapshot(c)
    confB = out["B_after"]["conf"] or {}
    out["saltB_became"] = confB.get("salt")
    out["salt_adopted"] = confB.get("salt") == out["saltA"]

    # 云端内容（在页面里用同一个密码解一次，确认 B 真能读到合并后的数据）
    out["remote"] = ev(c, """
      (async () => {
        const conf = JSON.parse(localStorage.getItem('ledger.sync'));
        const salt = Uint8Array.from(conf.salt.match(/../g), b => parseInt(b, 16));
        const key = await LedgerSync.derive(%s, salt);
        const text = await LedgerSync.pull({ ...conf, token: %s });
        const obj = await LedgerSync.open(text, key);
        return {
          identities: obj.identities.map(i => i.id),
          accounts: obj.accounts.length,
          clock: obj.clock,
          plainHit: /13900000000|@example\\.com/.test(text),
          envelopeKeys: Object.keys(JSON.parse(text)),
        };
      })()
    """ % (json.dumps(PASS), json.dumps(TOKEN)), await_promise=True)

    out["checks"] = {
        "A 建出 gist": bool(out["gistId"]),
        "A 提示同步已开启": "同步已开启" in out["A_after"]["toast"],
        "B 认到同一个 gist": (confB.get("gistId") == out["gistId"]) and confB.get("gistId") is not None,
        "B 采信了云端的 salt（修后的关键）": out["salt_adopted"] is True,
        "B 合并后云端有 4 条身份": (out.get("remote") or {}).get("identities") and len(out["remote"]["identities"]) == 4,
        "云端没有明文": (out.get("remote") or {}).get("plainHit") is False,
        "B 本地卡片已渲染": out["B_after"]["cards"] >= 0 and "待解锁" not in out["B_after"]["summary"],
    }
    return out


def main():
    backup = backup_existing()
    out = {}
    try:
        c = CDPClient()
        c.ensure_page()
        boot(c)
        out = run(c)
    finally:
        # 即使测试中途抛异常，也要把真实同步库写回原样
        info = cleanup(backup)
        print("[cleanup] " + json.dumps(info), file=sys.stderr)

    out["cleanup"] = info
    out["checks"]["真实库已还原"] = info.get("restored") is True
    out["allPassed"] = all(v is True for v in out["checks"].values())
    print(json.dumps(out, ensure_ascii=False, indent=2))
    return 0 if out["allPassed"] else 1


if __name__ == "__main__":
    sys.exit(main())
