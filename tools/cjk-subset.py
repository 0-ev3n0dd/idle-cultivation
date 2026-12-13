#!/usr/bin/env python3
"""Rebuild assets/fonts/IdleCJK-{Regular,Bold}.woff2: Noto Serif CJK TC subset to every CJK character used by the game.
Needs fonttools + brotli and the Noto Serif CJK .ttc files (fonts-noto-cjk). Run: python3 tools/cjk-subset.py"""
import os, subprocess, tempfile
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
chars = set()
for f in ["index.html", "game.js", "ui.js", "fx.js", "style.css"]:
    for c in open(os.path.join(ROOT, f), encoding="utf8").read():
        o = ord(c)
        if 0x2E80 <= o <= 0x9FFF or 0xF900 <= o <= 0xFAFF or 0x3000 <= o <= 0x303F or 0xFF00 <= o <= 0xFFEF:
            chars.add(c)
with tempfile.NamedTemporaryFile("w", encoding="utf8", suffix=".txt", delete=False) as t:
    t.write("".join(sorted(chars)))
for w in ["Regular", "Bold"]:
    subprocess.check_call(["pyftsubset", "/usr/share/fonts/opentype/noto/NotoSerifCJK-%s.ttc" % w, "--font-number=3", "--text-file=" + t.name,
        "--flavor=woff2", "--output-file=" + os.path.join(ROOT, "assets/fonts/IdleCJK-%s.woff2" % w), "--layout-features=", "--no-hinting", "--desubroutinize"])
print("%d characters subset" % len(chars))
