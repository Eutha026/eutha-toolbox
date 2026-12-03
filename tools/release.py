#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
一键发布脚本（插件收纳工具箱 / Plugin Hub）

流程：
  1. 预检：gh 是否已授权；没授权就自动申请设备码、弹出授权页、轮询等待
  2. 改版本号（manifest / index.html / main.js / version.json / README）
  3. 跑自测（panel-harness + update-test）
  4. 打包 zip（打包完算 sha256）
  5. 装进本机 %APPDATA%\\Adobe\\CEP\\extensions，供你先在 Illustrator 里验
  6. 你确认后加 --publish：git commit/tag/push → gh release create → 回填 version.json

用法：
  python tools/release.py --version 1.0.0                 # 走到「本地装好」就停（临门一脚）
  python tools/release.py --version 1.0.0 --publish       # 真发布
  python tools/release.py --version 1.0.0 --notes "首版"   # 带发布说明
"""
import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.parse
import urllib.request
import webbrowser
import zipfile
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent          # AiToolbox/
GH = r"C:\Program Files\GitHub CLI\gh.exe"
PROXY = "http://127.0.0.1:7897"
OWNER, REPO = "Eutha026", "eutha-toolbox"
CLIENT_ID = "178c6fc778ccc68e1d6a"                      # GitHub CLI 的 OAuth client
EXT_ID = "com.eutha.toolbox"
CEP_DIR = Path(os.environ["APPDATA"]) / "Adobe" / "CEP" / "extensions" / EXT_ID
NODE = r"D:\Programs\DeepSeekHarness\resources\runtime\primary-runtime\dependencies\node\bin\node.exe"

ENV = dict(os.environ)
ENV.setdefault("HTTPS_PROXY", PROXY)
ENV.setdefault("HTTP_PROXY", PROXY)
ENV.setdefault("https_proxy", PROXY)
ENV.setdefault("http_proxy", PROXY)

ZIP_SKIP = {"cache", ".git", "tests", "tools", "__pycache__", "dist"}


# ---------------------------------------------------------------- 基础工具
def _safe_print(msg):
    try:
        print(msg, flush=True)
    except UnicodeEncodeError:
        enc = sys.stdout.encoding or "utf-8"
        print(str(msg).encode(enc, "replace").decode(enc, "replace"), flush=True)


def say(msg):
    _safe_print(msg)


def run(cmd, cwd=None, check=True, capture=True, stdin_text=None):
    p = subprocess.run(cmd, cwd=str(cwd or ROOT), env=ENV, text=True, encoding="utf-8",
                       errors="replace", input=stdin_text, capture_output=capture)
    if check and p.returncode != 0:
        raise SystemExit(f"命令失败({' '.join(cmd)}):\n{(p.stderr or p.stdout or '')[:800]}")
    return p


def read(p):
    return Path(p).read_text(encoding="utf-8")


def write(p, s):
    Path(p).write_text(s, encoding="utf-8")


def sha256_of(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


# ---------------------------------------------------------------- 1. 授权预检
def _api(url, data=None):
    body = urllib.parse.urlencode(data).encode() if data else None
    req = urllib.request.Request(url, data=body,
                                 headers={"Accept": "application/json",
                                          "User-Agent": "eutha-toolbox-release"})
    opener = urllib.request.build_opener(
        urllib.request.ProxyHandler({"https": PROXY, "http": PROXY}))
    with opener.open(req, timeout=30) as r:
        return json.loads(r.read().decode())


def gh_authed():
    p = run([GH, "api", "user", "--jq", ".login"], check=False)
    return p.returncode == 0 and p.stdout.strip() != ""


def device_login():
    say("没有可用的 GitHub 凭证，开始设备码授权…")
    try:
        d = _api("https://github.com/login/device/code",
                 {"client_id": CLIENT_ID, "scope": "repo read:org workflow"})
    except Exception as e:
        raise SystemExit(f"申请设备码失败（网络？代理？）：{e}")
    url = f"https://github.com/login/device?user_code={d['user_code']}"
    say(f"  一次性码：{d['user_code']}")
    say(f"  已尝试自动打开：{url}")
    try:
        webbrowser.open(url)
    except Exception:
        pass
    say("  …在浏览器里点 Authorize 就行，这边会自动继续（15 分钟内有效）")

    interval, deadline = d.get("interval", 5), time.time() + d.get("expires_in", 900) - 10
    while time.time() < deadline:
        time.sleep(interval)
        try:
            r = _api("https://github.com/login/oauth/access_token",
                     {"client_id": CLIENT_ID, "device_code": d["device_code"],
                      "grant_type": "urn:ietf:params:oauth:grant-type:device_code"})
        except Exception:
            continue
        if r.get("access_token"):
            p = subprocess.run([GH, "auth", "login", "--hostname", "github.com",
                                "--git-protocol", "https", "--with-token"],
                               input=r["access_token"], text=True, encoding="utf-8", errors="replace",
                               capture_output=True, env=ENV)
            if p.returncode != 0:
                raise SystemExit("写入 gh 配置失败：" + (p.stderr or "")[:400])
            say("  授权完成 ✔")
            return
        if r.get("error") == "slow_down":
            interval += 5
        elif r.get("error") in ("expired_token", "access_denied"):
            raise SystemExit("授权失败或被拒绝：" + r.get("error", ""))
    raise SystemExit("等待授权超时")


def precheck():
    if not Path(GH).exists():
        raise SystemExit(f"找不到 gh：{GH}")
    if not gh_authed():
        device_login()
    who = run([GH, "api", "user", "--jq", ".login"]).stdout.strip()
    say(f"GitHub 凭证正常：{who}")
    if who.lower() != OWNER.lower():
        raise SystemExit(f"当前账号是 {who}，但项目配置的是 {OWNER}，先改脚本里的 OWNER")
    return who


# ---------------------------------------------------------------- 2. 改版本号
def bump(version):
    changed = []

    def sub(path, pattern, repl, label):
        s = read(path)
        s2 = re.sub(pattern, repl, s)
        if s2 != s:
            write(path, s2)
            changed.append(label)

    m = ROOT / "CSXS" / "manifest.xml"
    sub(m, r'ExtensionBundleVersion="[^"]*"', f'ExtensionBundleVersion="{version}"', "manifest.bundle")
    sub(m, r'(<Extension Id="com\.eutha\.toolbox\.panel" Version=")[^"]*(")', rf'\g<1>{version}\g<2>', "manifest.ext")

    h = ROOT / "index.html"
    sub(h, r'(<span id="ver" class="ver">)v[^<]*(</span>)', rf'\g<1>v{version}\g<2>', "html.ver")
    short = ".".join(version.split(".")[:2])
    sub(h, r'(· ver )[0-9.]+(</div>)', rf'\g<1>{short}\g<2>', "html.sig")
    sub(h, r'\?v=[0-9.]+', f'?v={version}', "html.cache")

    j = ROOT / "js" / "main.js"
    sub(j, r"var APP_VERSION = '[^']*'", f"var APP_VERSION = '{version}'", "main.version")

    v = ROOT / "version.json"
    data = json.loads(read(v))
    data["version"] = version
    data["pubDate"] = date.today().isoformat()
    write(v, json.dumps(data, ensure_ascii=False, indent=2) + "\n")
    changed.append("version.json")

    r = ROOT / "README.md"
    sub(r, r'version-[0-9.]+-blue', f'version-{version}-blue', "readme.badge")

    say("版本号：" + ("、".join(changed) if changed else "已是 " + version))


# ---------------------------------------------------------------- 3. 自测
def selftest():
    for name in ("tests/core-test.js", "tests/scan-test.js", "tests/update-test.js", "tests/smoke.js"):
        say(f"  跑 {name} …")
        p = run([NODE, str(ROOT / name)], check=False)
        out = (p.stdout or "") + (p.stderr or "")
        if p.returncode != 0:
            say(out[-2500:])
            raise SystemExit(f"{name} 没通过，先修再发")
        tail = [l for l in out.strip().splitlines() if "PASS" in l or "结果" in l or "ALL" in l]
        say("    " + (tail[-1] if tail else "ok"))
    say("自测全过")


# ---------------------------------------------------------------- 4. 打包
def build_zip(version):
    dist = ROOT / "dist"
    dist.mkdir(exist_ok=True)
    out = dist / f"eutha-toolbox-{version}.zip"
    if out.exists():
        out.unlink()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for path in sorted(ROOT.rglob("*")):
            rel = path.relative_to(ROOT)
            if rel.parts and rel.parts[0] in ZIP_SKIP:
                continue
            if path.is_dir() or path.suffix == ".zip" or rel.name.startswith("."):
                continue
            z.write(path, str(rel).replace("\\", "/"))
    say(f"打包完成：{out.name}（{out.stat().st_size/1024:.1f} KB）")
    return out


# ---------------------------------------------------------------- 5. 装到本机
def install_local(version):
    if not CEP_DIR.parent.exists():
        CEP_DIR.parent.mkdir(parents=True, exist_ok=True)
    for name in list(CEP_DIR.glob("*")) if CEP_DIR.exists() else []:
        if name.name in ("cache",):
            continue
        if name.is_dir():
            shutil.rmtree(name, ignore_errors=True)
        else:
            try:
                name.unlink()
            except OSError:
                pass
    CEP_DIR.mkdir(parents=True, exist_ok=True)
    for path in sorted(ROOT.rglob("*")):
        rel = path.relative_to(ROOT)
        if rel.parts and rel.parts[0] in ZIP_SKIP:
            continue
        if path.is_dir() or path.suffix == ".zip" or rel.name.startswith("."):
            continue
        dst = CEP_DIR / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(path, dst)
    say(f"已装到本机：{CEP_DIR}")


# ---------------------------------------------------------------- 6. 发布
def ensure_repo():
    """第一次发布：本地还没 origin 就顺手把 GitHub 仓库建出来。"""
    remotes = run(["git", "remote"], check=False).stdout
    if "origin" in remotes.split():
        return
    say(f"还没有 origin，创建 GitHub 仓库 {OWNER}/{REPO} …")
    run([GH, "repo", "create", f"{OWNER}/{REPO}", "--public",
         "--source", ".", "--remote", "origin",
         "--description", "插件收纳工具箱 — 把 Illustrator 的面板与脚本收进一个面板"])
    say("仓库已创建")


def git_publish(version, zip_path):
    ensure_repo()
    run(["git", "add", "-A"])
    st = run(["git", "status", "--porcelain"], check=False).stdout.strip()
    if st:
        run(["git", "commit", "-m", f"release: v{version}"])
    run(["git", "push", "origin", "main"])
    tag = f"v{version}"
    if run(["git", "tag", "--list", tag]).stdout.strip():
        run(["git", "tag", "-d", tag], check=False)
    run(["git", "tag", "-a", tag, "-m", f"v{version}"])
    run(["git", "push", "origin", tag])
    say(f"已推送代码与标签 {tag}")


def gh_release(version, zip_path, notes):
    tag = f"v{version}"
    exists = run([GH, "release", "view", tag], check=False)
    if exists.returncode == 0:
        run([GH, "release", "upload", tag, str(zip_path), "--clobber"])
        say(f"Release {tag} 已存在，资产已替换")
    else:
        run([GH, "release", "create", tag,
             "--title", f"插件收纳工具箱 v{version}",
             "--notes", notes or f"v{version}",
             str(zip_path)])
        say(f"已创建 Release {tag}")
    url = f"https://github.com/{OWNER}/{REPO}/releases/latest/download/{zip_path.name}"
    return url


def upload_manifest_asset(version):
    """把回填好 sha256 的 version.json 作为 Release 资产上传。

    面板的更新检查第一个源就是 releases/latest/download/version.json：
    github.com 主机在国内可直连性比 raw.githubusercontent 好得多。
    """
    tag = f"v{version}"
    v = ROOT / "version.json"
    r = run([GH, "release", "upload", tag, str(v), "--clobber"], check=False)
    if r.returncode == 0:
        say("version.json 已作为 Release 资产上传")
    else:
        say("! version.json 资产上传失败（面板仍可退回仓库内的清单）")


def write_manifest_json(version, zip_path, notes):
    v = ROOT / "version.json"
    data = json.loads(read(v))
    data.update({
        "version": version,
        "zip": f"https://github.com/{OWNER}/{REPO}/releases/latest/download/{zip_path.name}",
        "zipFallback": f"https://{OWNER.lower()}.github.io/{REPO}/dist/{zip_path.name}",
        "sha256": sha256_of(zip_path),
        "size": zip_path.stat().st_size,
        "notes": notes or data.get("notes", ""),
        "pubDate": date.today().isoformat(),
    })
    write(v, json.dumps(data, ensure_ascii=False, indent=2) + "\n")
    run(["git", "add", "version.json"])
    run(["git", "commit", "-m", f"release: 更新 version.json 到 v{version}"], check=False)
    run(["git", "push", "origin", "main"], check=False)
    say("version.json 已回填 sha256 并推送")


# ---------------------------------------------------------------- main
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--version", required=True, help="例如 1.0.0")
    ap.add_argument("--notes", default="", help="发行说明")
    ap.add_argument("--publish", action="store_true", help="真的推 GitHub 并发 Release")
    ap.add_argument("--skip-login", action="store_true", help="跳过 gh 授权预检")
    args = ap.parse_args()

    say("=" * 60)
    say(f"更好的旋转 · 发布 v{args.version}" + ("" if args.publish else "（临门一脚：只到本地安装）"))
    say("=" * 60)

    if not args.skip_login:
        precheck()
    selftest()
    bump(args.version)
    zip_path = build_zip(args.version)
    install_local(args.version)

    if not args.publish:
        say("")
        say("已经就差最后一步了。现在请：")
        say("  1) 重启 Illustrator → 窗口 > 扩展功能 > 更好的旋转，确认面板正常")
        say("  2) 选个对象试一次「应用」，确认编组与撤销都对")
        say("  3) 满意后运行： python tools/release.py --version %s --publish" % args.version)
        return

    git_publish(args.version, zip_path)
    url = gh_release(args.version, zip_path, args.notes)
    write_manifest_json(args.version, zip_path, args.notes)
    upload_manifest_asset(args.version)
    say("")
    say(f"✅ 发布完成：https://github.com/{OWNER}/{REPO}/releases/tag/v{args.version}")
    say(f"下载直链：{url}")
    say("记得让面板重启一次再测「检查更新」")


if __name__ == "__main__":
    main()
