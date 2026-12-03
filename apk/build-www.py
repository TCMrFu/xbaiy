#!/usr/bin/env python3
"""把 ledger/ 的静态文件装配成 Capacitor 的 www/，并施加 WebView 里必须改的两处。

不直接改 ledger/：那是线上 PWA 的源码，Service Worker 和 manifest 在那边是必需的。
补丁用精确字符串替换，替换不到就报错退出，避免静默失效后打出一个坏包。
"""
import json
import os
import re
import shutil
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(ROOT, "..", "ledger")
DST = os.path.join(ROOT, "www")

# APK 里只要运行期资源；截图、工具脚本、说明页、README 都不进包
KEEP = [
    "index.html", "styles.css", "app.js", "backup-crypto.js", "sync.js", "applock.js",
    "sites.js", "query.js", "import-parse.js",
    "manifest.webmanifest", "icon.svg",
    "icon-192.png", "icon-256.png", "icon-512.png", "icon-maskable-512.png", "apple-touch-icon.png",
    "fonts",
]

# 1) WebView 里不需要也不该有 Service Worker。Capacitor 用 https://localhost 提供本地资源，
#    只判 protocol 会照样注册，所以补一个 host 判断。
SW_OLD = "if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {"
SW_NEW = "if ('serviceWorker' in navigator && location.protocol.startsWith('http') && location.hostname !== 'localhost' && !window.Capacitor) {"

# 2) Capacitor 的 JS 侧。原生只负责把 AppPlugin 这个 Java 类加载起来，而
#    window.Capacitor.Plugins.App 要等 registerPlugin('App') 跑过才存在。本项目没有打包器，
#    所以直接把官方 bundle 塞进包。漏了这两个文件，app.js 里 `if (App)` 永远为假，
#    返回键监听根本不会注册，按返回键就是「毫无反应」。
#    capacitor.js 用 `r = t.Capacitor || {}` + `r.Plugins = r.Plugins || {}` 复用原生注入的
#    那个对象，是增强而不是替换，所以加载顺序只要在 app.js 之前即可。
CAP_BUNDLES = [
    ("node_modules/@capacitor/core/dist/capacitor.js", "capacitor.js"),
    ("node_modules/@capacitor/app/dist/plugin.js", "capacitor-app.js"),
]
INDEX_ANCHOR = '  <script src="app.js"></script>'
CAP_SCRIPTS = (
    '  <script src="capacitor.js"></script>\n'
    '  <script src="capacitor-app.js"></script>\n'
    '  <script src="app.js"></script>'
)

PATCHES = [
    ("app.js", SW_OLD, SW_NEW),
    ("index.html", INDEX_ANCHOR, CAP_SCRIPTS),
]

# 截图只给浏览器安装横幅用，APK 里不装。KEEP 不拷它们，manifest 里的引用就得一并删掉，
# 否则包里留下一组指不到文件的死链。线上 PWA 那份 manifest 不经过这里，screenshots 照旧保留。
MANIFEST = "manifest.webmanifest"
SHOT_RE = re.compile(r',\s*"screenshots"\s*:\s*\[[\s\S]*?\n\s*\]')


def main():
    if not os.path.isdir(SRC):
        print(f"找不到源目录 {SRC}")
        return 1
    if os.path.isdir(DST):
        shutil.rmtree(DST)
    os.makedirs(DST)

    for name in KEEP:
        s = os.path.join(SRC, name)
        if not os.path.exists(s):
            print(f"缺少资源 {name}")
            return 1
        if os.path.isdir(s):
            shutil.copytree(s, os.path.join(DST, name))
        else:
            shutil.copy2(s, os.path.join(DST, name))

    for rel, dst_name in CAP_BUNDLES:
        s = os.path.join(ROOT, rel)
        if not os.path.exists(s):
            print(f"缺少 {rel} —— 先跑 npm i @capacitor/core @capacitor/app")
            return 1
        shutil.copy2(s, os.path.join(DST, dst_name))

    for name, old, new in PATCHES:
        p = os.path.join(DST, name)
        with open(p, encoding="utf-8") as f:
            text = f.read()
        if old not in text:
            print(f"补丁锚点没找到：{name} —— 源码可能已改动，先核对再打包")
            return 1
        with open(p, "w", encoding="utf-8", newline="\n") as f:
            f.write(text.replace(old, new, 1))
        print(f"patched {name}")

    # manifest 去掉 screenshots：包内没有截图文件，引用留着就是死链
    mp = os.path.join(DST, MANIFEST)
    with open(mp, encoding="utf-8") as f:
        text = f.read()
    text, n = SHOT_RE.subn("", text, count=1)
    if n != 1:
        print("manifest 里找不到 screenshots 块 —— 源文件可能已改，先核对再打包")
        return 1
    try:
        data = json.loads(text)
    except ValueError as e:
        print(f"删掉 screenshots 后 manifest 不是合法 JSON：{e}")
        return 1
    if "screenshots" in data:
        print("screenshots 没删干净")
        return 1
    with open(mp, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
    print(f"patched {MANIFEST}（移除 screenshots）")

    total = 0
    for n in KEEP + [b for _, b in CAP_BUNDLES]:
        p = os.path.join(DST, n)
        if os.path.isdir(p):
            total += sum(os.path.getsize(os.path.join(root, f))
                         for root, _, files in os.walk(p) for f in files)
        else:
            total += os.path.getsize(p)
    print(f"www/ 就绪：{len(KEEP) + len(CAP_BUNDLES)} 项，{total/1024:.0f} KB")
    return 0


if __name__ == "__main__":
    sys.exit(main())
