#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""校验 ExtendScript（.jsx）语法：剥掉预处理指令后借道 node --check。

用法：
    python tools/check_jsx.py jsx/host.jsx jsx/selftest.jsx
"""
import re
import subprocess
import sys
import tempfile
from pathlib import Path

NODE = r"D:\Programs\DeepSeekHarness\resources\runtime\primary-runtime\dependencies\node\bin\node.exe"
STRIP = re.compile(r"(?m)^#(target|include|includepath)\b.*$")


def check(path):
    src = Path(path).read_text(encoding="utf-8", errors="replace")
    cleaned = STRIP.sub("", src)
    tmp = Path(tempfile.gettempdir()) / (Path(path).stem + "_check.js")
    tmp.write_text(cleaned, encoding="utf-8")
    p = subprocess.run([NODE, "--check", str(tmp)], capture_output=True, text=True,
                       encoding="utf-8", errors="replace")
    if p.returncode == 0:
        print(f"OK   {path}")
        return True
    print(f"FAIL {path}\n{p.stderr[:1500]}")
    return False


if __name__ == "__main__":
    files = sys.argv[1:] or ["jsx/host.jsx"]
    ok = all([check(f) for f in files])
    sys.exit(0 if ok else 1)
