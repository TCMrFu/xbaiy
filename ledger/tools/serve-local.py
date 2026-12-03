#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""以 no-store 提供 ledger/ 源码目录，用于在改完代码后立刻实测（避免 SW cache-first 造成「改了没生效」）。

用法：python tools/serve-local.py [port]   默认 8779
"""
import os
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8779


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
    print(f"serving {ROOT} at http://127.0.0.1:{PORT}/  (no-store)")
    ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
