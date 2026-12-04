#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""一次性脚本：把海外主流站点插进 sites.js 对应分类段落，并给已有条目补别名。

从后往前插，避免插入后行号错位。已存在的名称会跳过，重复跑安全。
"""
import io
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITES = os.path.join(ROOT, 'sites.js')
sys.path.insert(0, os.path.join(ROOT, 'tools'))

from overseas_data import NEW, ALIASES  # noqa: E402


def esc(s):
    return s.replace("'", "\\'")


def section_bounds(lines, cat):
    """返回 (起, 止) 行号，止为下一条注释或 ]; 的位置。"""
    start = None
    for i, line in enumerate(lines):
        if re.match(r"^\s*// ---------- %s ----------$" % re.escape(cat), line):
            start = i
            break
    if start is None:
        return None
    for j in range(start + 1, len(lines)):
        if re.match(r"^\s*// ---------- \S+ ----------$", lines[j]) or re.match(r"^\s*\];", lines[j]):
            end = j
            break
    else:
        return None
    while end - 1 > start and lines[end - 1].strip() == '':
        end -= 1
    return start, end


def insert_new(lines, existing):
    added = 0
    # 按段落起始行号从大到小处理，前面的插入不影响后面的位置
    todo = []
    for cat in NEW:
        b = section_bounds(lines, cat)
        if b:
            todo.append((b[1], cat))
    todo.sort(reverse=True)
    for end, cat in todo:
        block = []
        for name, domain, color, alias in NEW[cat]:
            if name in existing:
                continue
            af = ", '" + esc(alias) + "'" if alias else ''
            block.append("    ['%s', '%s', '%s', '%s'%s]," % (esc(name), domain, cat, color, af))
            existing.add(name)
        if not block:
            continue
        for k, b in enumerate(block):
            lines.insert(end + k, b)
        added += len(block)
    return added


def add_aliases(lines, existing):
    """给已有条目加第 5 字段。已有别名的不动。"""
    touched = 0
    missing = []
    for i, line in enumerate(lines):
        m = re.match(r"^(\s*)\['([^']+)', '([^']*)', '([^']+)', '([^']+)'\],\s*$", line)
        if not m:
            continue
        indent, name, domain, cat, color = m.groups()
        alias = ALIASES.get(name)
        if alias is None:
            continue
        if not alias:
            continue
        lines[i] = "%s['%s', '%s', '%s', '%s', '%s']," % (
            indent, esc(name), domain, cat, color, esc(alias))
        touched += 1
    for name in ALIASES:
        if name not in existing:
            missing.append(name)
    return touched, missing


def main():
    with io.open(SITES, encoding='utf-8') as f:
        src = f.read()
    lines = src.split('\n')
    existing = set(re.findall(r"^\s*\['([^']+)',", src, re.M))

    added = insert_new(lines, existing)
    touched, missing = add_aliases(lines, existing)

    with io.open(SITES, 'w', encoding='utf-8', newline='') as f:
        f.write('\n'.join(lines))

    print('新增站点 %d 条，补别名 %d 条' % (added, touched))
    if missing:
        print('别名表里找不到的站点（已跳过）：', ', '.join(missing))
    return 0


if __name__ == '__main__':
    sys.exit(main())
