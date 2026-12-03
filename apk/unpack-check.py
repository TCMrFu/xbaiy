import zipfile, hashlib, os, sys, json

APK = "dist/ledger-1.0.apk"
OUT = "apk-inspect"

zf = zipfile.ZipFile(APK)

# 1) assets/public 下的所有前端资源
items = []
for info in zf.infolist():
    if info.filename.startswith("assets/public/"):
        items.append(info)
items.sort(key=lambda i: i.filename)

total = sum(i.file_size for i in items)
print(f"APK: {os.path.basename(APK)}  {os.path.getsize(APK):,} bytes")
print(f"assets/public: {len(items)} files, uncompressed {total:,} bytes")
print()
print(f"{'bytes':>9}  {'zbytes':>9}  sha256[:12]    path")
print("-" * 92)
for i in items:
    data = zf.read(i.filename)
    h = hashlib.sha256(data).hexdigest()[:12]
    rel = i.filename[len("assets/public/"):]
    print(f"{i.file_size:9,}  {i.compress_size:9,}  {h}  {rel}")

# 2) 抽取到 apk-inspect/ 供本地起服务
os.makedirs(OUT, exist_ok=True)
for i in items:
    rel = i.filename[len("assets/public/"):]
    dest = os.path.join(OUT, rel)
    os.makedirs(os.path.dirname(dest) or OUT, exist_ok=True)
    with open(dest, "wb") as f:
        f.write(zf.read(i.filename))
print()
print(f"extracted -> {OUT}/")

# 3) 关键资源完整性体检
# 注意：sw.js 不进包（WebView 里由 app.js 的条件短路掉），截图也不进包（manifest 里已移除引用）。
# capacitor.js / capacitor-app.js 必须进包：原生只加载 AppPlugin 的 Java 类，Plugins.App 靠
# 这两个文件里的 registerPlugin 建出来，缺了返回键监听就不会注册。
need = [
    "index.html", "styles.css", "app.js", "backup-crypto.js", "sync.js", "applock.js",
    "capacitor.js", "capacitor-app.js",
    "manifest.webmanifest", "icon.svg",
    "icon-192.png", "icon-256.png", "icon-512.png", "icon-maskable-512.png",
    "apple-touch-icon.png",
]
print()
print("关键资源检查:")
missing = []
for n in need:
    p = os.path.join(OUT, n)
    ok = os.path.isfile(p) and os.path.getsize(p) > 0
    if not ok:
        missing.append(n)
    print(f"  {'OK  ' if ok else 'MISS'} {n:<26} {os.path.getsize(p) if os.path.isfile(p) else 0:>8,} bytes")

# 4) PNG 魔术字节 + 尺寸
def png_size(p):
    with open(p, "rb") as f:
        d = f.read(33)
    if len(d) < 33 or d[:8] != b"\x89PNG\r\n\x1a\n":
        return None
    import struct
    w, h = struct.unpack(">II", d[16:24])
    return (w, h)

print()
print("PNG 头校验:")
for n in need:
    if not n.endswith(".png"):
        continue
    p = os.path.join(OUT, n)
    if os.path.isfile(p):
        s = png_size(p)
        print(f"  {'OK  ' if s else 'BAD '} {n:<26} {s if s else 'not a valid PNG'}")

# 5) manifest 引用 vs 包内实际
mp = os.path.join(OUT, "manifest.webmanifest")
if os.path.isfile(mp):
    m = json.load(open(mp, encoding="utf-8"))
    print()
    print("manifest 引用一致性:")
    refs = [ic.get("src") for ic in m.get("icons", [])] + [s.get("src") for s in m.get("screenshots", [])]
    for r in refs:
        if not r:
            continue
        p = os.path.join(OUT, r.lstrip("./"))
        print(f"  {'OK  ' if os.path.isfile(p) else 'MISS'} {r}")
    print(f"  name={m.get('name')}  start_url={m.get('start_url')}  display={m.get('display')}")
    # APK 里不装截图，manifest 必须不再引用它们，否则就是死链
    dangling = "screenshots" in m
    print(f"  {'BAD ' if dangling else 'OK  '} screenshots 字段已移除")
    if dangling:
        missing.append("screenshots 仍被 manifest 引用")

# 6) WebView 里 SW 必须被短路（两处条件缺一不可）
aj = os.path.join(OUT, "app.js")
if os.path.isfile(aj):
    src = open(aj, encoding="utf-8").read()
    ok = "location.hostname !== 'localhost'" in src and "!window.Capacitor" in src
    print()
    print(f"  {'OK  ' if ok else 'BAD '} app.js 中 Service Worker 注册已短路")
    if not ok:
        missing.append("app.js 的 SW 短路条件缺失")

# 7) 返回键依赖的脚本顺序：capacitor.js → capacitor-app.js → app.js，顺序反了就白搭
ih = os.path.join(OUT, "index.html")
if os.path.isfile(ih):
    src = open(ih, encoding="utf-8").read()
    i_core = src.find('src="capacitor.js"')
    i_plug = src.find('src="capacitor-app.js"')
    i_main = src.find('src="app.js"')
    ok = -1 < i_core < i_plug < i_main
    print()
    print(f"  {'OK  ' if ok else 'BAD '} Capacitor 脚本按 core → 插件 → app.js 顺序加载")
    if not ok:
        missing.append("capacitor 脚本缺失或顺序错误")

print()
print("MISSING:", missing if missing else "none")
