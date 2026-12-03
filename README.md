# 插件收纳工具箱

> 把散落在 Illustrator 各处的面板、脚本收进一个常驻面板，点一下就打开。
> By Eutha & 大肥鱼施工队 · ver 0.10

![version](https://img.shields.io/badge/version-1.0.5-blue)

## 这是什么

Illustrator 装了一堆 CEP 扩展（Overlord、更好的旋转……）和一堆 .jsx 脚本后，每次都要
`窗口 > 扩展功能 > 某某` 或者 `文件 > 脚本 > 其他脚本` 翻半天。这个面板把它们**列成一张表**：

- **已装面板**：自动扫描 CEP 扩展目录，列出所有支持 Illustrator 的可停靠面板，点名字直接调起；
- **脚本**：扫描你指定的脚本目录（默认 `D:/AIToolbox/scripts`），一层子目录=一个分组，点名字在 Illustrator 里执行；
- 顶部搜索框按名字/分组实时过滤；
- 面板常驻右侧停靠栏，窗口大小、位置都会被 Illustrator 记住。

## 安装

1. 双击 `install.bat`（会把文件拷到 `%APPDATA%\Adobe\CEP\extensions\com.eutha.toolbox`，
   并给 CSXS.5–CSXS.20 打开 `PlayerDebugMode`，**不需要管理员权限**）；
2. 重启 Illustrator；
3. `窗口 > 扩展功能 > 插件收纳工具箱`。

手动安装也行：把整个文件夹拷到
`C:\Users\<你>\AppData\Roaming\Adobe\CEP\extensions\com.eutha.toolbox`，然后照上面第 2、3 步。

## 放脚本

默认目录 `D:/AIToolbox/scripts`（纯 ASCII 路径，避免 ExtendScript 读中文路径出错）：

```
D:/AIToolbox/scripts/
├── hello.jsx              -> 显示在「脚本」分组
├── TeX/
│   ├── InTeXLateX 3.14.jsx -> 显示在「TeX」分组
│   └── 清理.jsx
└── 名片/
    └── 阵列.jsx            -> 显示在「名片」分组
```

面板底部「目录」按钮可以换目录，选择会记在本地。改完脚本点右上角「刷新」。

## 自测

```bash
node tests/core-test.js     # 纯函数（路径归一、转义、搜索、token 解析）
node tests/smoke.js         # manifest / 版本号四处一致 / 水印 / 脚本引用顺序
node tests/update-test.js   # 更新链路（本地起 http 模拟 GitHub，17 项）
```

## 发布

```bash
python tools/release.py --version 0.11.0              # 改版本号→自测→打包→装到本机（临门一脚）
python tools/release.py --version 0.11.0 --publish    # 真发布：commit/tag/push → gh release
```

发布脚本做的事：改四处版本号（manifest / index.html / main.js / version.json）→ 跑三个自测 →
打 `dist/eutha-toolbox-<ver>.zip` → 覆盖本机 CEP 目录 → （加 `--publish`）提交、打标签、推 GitHub、
建 Release 上传压缩包、把 sha256/大小/发布日期回填进 `version.json` 再推一次。

## 更新机制

面板底部有版本号与「检查更新」。启动 1.5 秒后静默读一次
`https://raw.githubusercontent.com/Eutha026/eutha-toolbox/main/version.json`
（失败自动切 jsDelivr 镜像），有新版本才把按钮变成「更新到 vX.Y.Z」；
**点它才会下载**，下载后校验 sha256，通过才解压覆盖自身，最后提示重启 Illustrator。
更新永不静默执行——因为插件会往你的文档里写东西。

## 目录结构

```
CSXS/manifest.xml   CEP 清单（面板名、版本、--enable-nodejs）
index.html          面板界面
css/panel.css
js/core.js          纯函数层（面板与 node 自测共用）
js/main.js          扫描 + 渲染 + 更新按钮
js/update.js        查版本/下载/校验/解压/覆盖
jsx/hello.jsx       示例脚本
tests/              三个自测
tools/release.py    一键发布
tools/check_jsx.py  .jsx 语法检查（借 node 的解析器）
install.bat         一键安装
version.json        版本清单（更新用）
```

## 许可

MIT，见 [LICENSE](LICENSE)。用出问题不负责，改出花样欢迎分享。
