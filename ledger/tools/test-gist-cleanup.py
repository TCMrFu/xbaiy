#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""gist-config.py 的备份/还原分支：不联网，用假 GitHub 接口验决策逻辑。

真机那轮只覆盖了「账号下已有库 → 备份 → 还原」。这里补两条它碰不到的路：
原本没有库时跑完要删掉测试新建的 gist；以及还原没生效时必须报 restored=False，
不能被当成通过。
"""
import importlib.util
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
os.environ.setdefault("GH_TOKEN", "ghp_fake")
os.environ.setdefault("SYNC_PASS", "fake-pass-8")

spec = importlib.util.spec_from_file_location("gistconf", os.path.join(HERE, "gist-config.py"))
gc = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gc)

FILE = gc.FILE


class FakeGH:
    """行为对齐真接口：列表 / 读取 / PATCH / DELETE。"""

    def __init__(self, items=None):
        self.items = dict(items or {})
        self.calls = []
        self.patch_status = 200
        self.patch_honors_body = True

    def __call__(self, path, method="GET", body=None):
        self.calls.append((method, path))
        if path.startswith("/gists?") and method == "GET":
            return 200, [{"id": k, "files": {FILE: {"filename": FILE}}} for k in self.items]
        if path.startswith("/gists/"):
            gid = path.split("/gists/", 1)[1]
            if method == "GET":
                if gid not in self.items:
                    return 404, None
                return 200, {"files": {FILE: {"content": self.items[gid]}}}
            if method == "PATCH":
                if self.patch_status != 200:
                    return self.patch_status, None
                if self.patch_honors_body:
                    self.items[gid] = body["files"][FILE]["content"]
                return 200, {"id": gid}
            if method == "DELETE":
                if gid in self.items:
                    del self.items[gid]
                    return 204, None
                return 404, None
        return 404, None


pass_n = fail_n = 0


def ok(name, cond, extra=None):
    global pass_n, fail_n
    if cond:
        pass_n += 1
        print("  PASS " + name)
    else:
        fail_n += 1
        print("  FAIL " + name + ("" if extra is None else " -> " + repr(extra)))


def use(fake):
    gc.api = fake
    return fake


# 1. 有库：备份 → 测试改坏 → 还原
f = use(FakeGH({"g1": '{"v":1,"salt":"aa"}'}))
b = gc.backup_existing()
ok("有库时拿到了备份", b and b["id"] == "g1" and b["content"] == '{"v":1,"salt":"aa"}', b)
f.items["g1"] = '{"v":1,"salt":"aa","dirty":1}'          # 模拟测试写入
r = gc.cleanup(b)
ok("还原后写回原内容", f.items["g1"] == '{"v":1,"salt":"aa"}', f.items["g1"])
ok("restored 为真", r["restored"] is True, r)

# 2. 原本没库：测试新建了 gist，跑完要删
f = use(FakeGH({}))
b = gc.backup_existing()
ok("没库时备份为 None", b is None, b)
f.items["g-new"] = '{"v":1}'                             # 测试自己建的
r = gc.cleanup(b)
ok("测试新建的 gist 被删掉", "g-new" not in f.items, list(f.items))
ok("delete 分支 restored 为真", r["restored"] is True and r.get("deleted") == "g-new", r)

# 3. 原本没库、测试也没建成（中途失败）：无事可做，不能算失败
f = use(FakeGH({}))
b = gc.backup_existing()
r = gc.cleanup(b)
ok("没库也没新库时不报错", r["restored"] is True and "deleted" not in r, r)

# 4. 服务端 PATCH 200 但内容没变：必须判失败
f = use(FakeGH({"g1": "ORIG"}))
b = gc.backup_existing()
f.items["g1"] = "DIRTY"
f.patch_honors_body = False
r = gc.cleanup(b)
ok("回写没生效时 restored 为假", r["restored"] is False, r)

# 5. PATCH 被拒
f = use(FakeGH({"g1": "ORIG"}))
b = gc.backup_existing()
f.patch_status = 403
r = gc.cleanup(b)
ok("PATCH 被拒时 restored 为假", r["restored"] is False and r["status"] == 403, r)

# 6. 多个库：取列表第一个，与 sync.js findGist 同语义
f = use(FakeGH({"old": "A", "new": "B"}))
b = gc.backup_existing()
ok("多库时取第一个", b["id"] == "old", b)

print("\n%d passed, %d failed" % (pass_n, fail_n))
sys.exit(1 if fail_n else 0)
