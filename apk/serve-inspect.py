#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""以 no-store 提供 apk-inspect/ 静态文件，模拟 Capacitor 本地资源服务。

APK 里 Capacitor 用 https://localhost 从 assets/public 提供文件；本地用 http://127.0.0.1:8772
指向从 APK 解出来的同一批字节。SW 在包内被短路不注册，所以无需 HTTPS 也能等价。
"""
import os
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "apk-inspect")
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8772


class H(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store, must-revalidate")
        self.send_header("Pragma", "no-cache")
        super().end_headers()

    def log_message(self, fmt, *args):
        sys.stderr.write("%s %s\n" % (self.address_string(), fmt % args))


if __name__ == "__main__":
    if not os.path.isdir(ROOT):
        print("先运行 unpack-check.py 解出 apk-inspect/")
        sys.exit(1)
    print(f"serving {ROOT} at http://127.0.0.1:{PORT}/  (no-store)")
    ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
