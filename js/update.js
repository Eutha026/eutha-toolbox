/* ============================================================
 * 插件收纳工具箱 · 更新模块
 * 职责：查版本清单 → 比对 → 下载 zip → 校验 → 解压覆盖自身
 * 说明：只在 CEP 面板内运行；没有 node 集成时自动降级为「只提示」。
 * ============================================================ */
(function (global) {
  'use strict';

  var node = null;
  try {
    node = {
      fs: require('fs'),
      https: require('https'),
      http: require('http'),
      os: require('os'),
      path: require('path'),
      crypto: require('crypto'),
      cp: require('child_process'),
      url: require('url')
    };
  } catch (e) {
    node = null;
  }

  var TBUpdate = {
    NODE: !!node,
    endpoints: [
      /* 1) GitHub Pages：自家域名、随 push 秒级更新，实测国内 0.45s 可直连。
         2) jsDelivr 的 @latest：速度好，但别名刷新有延迟（实测新发版后数分钟仍指向上一版）。
         3) Release 资产：github.com 主机，302 到 objects.githubusercontent，国内常超时。
         4) 仓库清单：/raw/ 再跳 raw.githubusercontent，国内基本不可直连。
         注意：@main 分支路径曾被 jsDelivr 缓存成两周前的旧版本，永远不要再用。 */
      'https://eutha026.github.io/eutha-toolbox/version.json',
      'https://cdn.jsdelivr.net/gh/Eutha026/eutha-toolbox@latest/version.json',
      'https://github.com/Eutha026/eutha-toolbox/releases/latest/download/version.json',
      'https://raw.githubusercontent.com/Eutha026/eutha-toolbox/main/version.json'
    ],
    timeout: 6000,   /* raw.githubusercontent 冷启动偶尔要 2~4 秒 */
    _meta: null,
    state: 'idle' // idle | checking | ready | downloading | verifying | installing | done | error
  };

  /* ---------- 工具 ---------- */

  function cmpVersion(a, b) {
    var pa = String(a || '0').split('.'), pb = String(b || '0').split('.');
    for (var i = 0; i < 3; i++) {
      var x = parseInt(pa[i], 10) || 0, y = parseInt(pb[i], 10) || 0;
      if (x !== y) return x > y ? 1 : -1;
    }
    return 0;
  }

  function humanSize(n) {
    if (!n) return '0 B';
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
    return (n / 1048576).toFixed(2) + ' MB';
  }

  function request(url, opts, cb) {
    // 支持 30x 跳转；超过 5 跳放弃
    var MAX = 5;
    function go(u, left) {
      var mod, uo;
      try {
        uo = new node.url.URL(u);
        mod = (uo.protocol === 'http:') ? node.http : node.https;
      } catch (e) {
        return cb(new Error('URL 无效: ' + u));
      }
      var req = mod.get({
        hostname: uo.hostname,
        port: uo.port || (uo.protocol === 'http:' ? 80 : 443),
        path: uo.pathname + uo.search,
        headers: Object.assign({ 'User-Agent': 'eutha-toolbox-updater' }, (opts && opts.headers) || {})
      }, function (res) {
        if ([301, 302, 303, 307, 308].indexOf(res.statusCode) >= 0 && res.headers.location && left > 0) {
          res.resume();
          var next = res.headers.location;
          if (next.charAt(0) === '/') next = uo.protocol + '//' + uo.host + next;
          return go(next, left - 1);
        }
        if (res.statusCode !== 200) {
          res.resume();
          return cb(new Error('HTTP ' + res.statusCode));
        }
        cb(null, res);
      });
      req.setTimeout((opts && opts.timeout) || TBUpdate.timeout, function () {
        req.destroy(new Error('连接超时'));
      });
      req.on('error', function (e) { cb(e); });
    }
    go(url, MAX);
  }

  function getText(url, cb) {
    request(url, null, function (err, res) {
      if (err) return cb(err);
      var chunks = [];
      var total = 0;
      res.on('data', function (d) {
        total += d.length;
        if (total > 512 * 1024) { res.destroy(); return cb(new Error('清单文件过大')); }
        chunks.push(d);
      });
      res.on('end', function () {
        try {
          cb(null, Buffer.concat(chunks).toString('utf8'));
        } catch (e) { cb(e); }
      });
      res.on('error', cb);
    });
  }

  function parseJSON(txt) {
    try {
      // 去掉可能存在的 BOM
      return JSON.parse(txt.replace(/^\uFEFF/, ''));
    } catch (e) {
      return null;
    }
  }

  /* ---------- 1. 查更新 ---------- */

  TBUpdate.check = function (localVersion, cb) {
    cb = cb || function () {};
    if (!node) return cb(new Error('未启用联网组件'));

    var urls = TBUpdate.endpoints.filter(Boolean);
    var i = 0;
    TBUpdate.state = 'checking';

    function tryNext(lastErr) {
      if (i >= urls.length) {
        TBUpdate.state = 'error';
        return cb(lastErr || new Error('所有更新源都不可用'));
      }
      var u = urls[i++] + (urls[i - 1].indexOf('?') >= 0 ? '&' : '?') + 't=' + Date.now();
      getText(u, function (err, txt) {
        if (err) return tryNext(err);
        var meta = parseJSON(txt);
        if (!meta || !meta.version) return tryNext(new Error('清单格式不对'));
        meta._source = u;
        TBUpdate._meta = meta;
        if (cmpVersion(meta.version, localVersion) > 0) {
          TBUpdate.state = 'ready';
          cb(null, meta, true);
        } else {
          TBUpdate.state = 'idle';
          cb(null, meta, false);
        }
      });
    }
    tryNext(null);
  };

  /* ---------- 2. 下载 ---------- */

  function downloadTo(url, destPath, meta, onProgress, cb) {
    request(url, null, function (err, res) {
      if (err) return cb(err);
      var expect = parseInt(res.headers['content-length'], 10) || meta.size || 0;
      var got = 0;
      var hash = node.crypto.createHash('sha256');
      var out = node.fs.createWriteStream(destPath);
      var finished = false;

      function fail(e) {
        if (finished) return;
        finished = true;
        try { out.close(); } catch (e2) {}
        try { node.fs.unlinkSync(destPath); } catch (e3) {}
        cb(e);
      }

      res.on('data', function (d) {
        got += d.length;
        hash.update(d);
        if (onProgress) onProgress(got, expect);
      });
      res.on('error', fail);
      out.on('error', fail);
      res.pipe(out);
      out.on('finish', function () {
        if (finished) return;
        finished = true;
        var sha = hash.digest('hex');
        if (meta.sha256 && sha.toLowerCase() !== String(meta.sha256).toLowerCase()) {
          try { node.fs.unlinkSync(destPath); } catch (e) {}
          return cb(new Error('校验失败（sha256 不匹配），已删除下载文件'));
        }
        if (meta.size && got !== meta.size) {
          try { node.fs.unlinkSync(destPath); } catch (e) {}
          return cb(new Error('文件不完整（' + got + '/' + meta.size + ' 字节）'));
        }
        cb(null, destPath, sha);
      });
    });
  }

  TBUpdate.download = function (meta, onProgress, cb) {
    if (!node) return cb(new Error('未启用联网组件'));
    var tmp = node.os.tmpdir();
    var zipPath = node.path.join(tmp, 'eutha-toolbox-' + (meta.version || 'x') + '.zip');
    var urls = [meta.zip, meta.zipFallback].filter(Boolean);
    var i = 0;
    TBUpdate.state = 'downloading';

    function tryNext(lastErr) {
      if (i >= urls.length) {
        TBUpdate.state = 'error';
        return cb(lastErr || new Error('下载源都不可用'));
      }
      downloadTo(urls[i++], zipPath, meta, onProgress, function (err, p, sha) {
        if (err) {
          // 校验失败不再换源重试（清单可能过期），直接报错
          if (/校验失败|不完整/.test(err.message)) return cb(err);
          return tryNext(err);
        }
        TBUpdate.state = 'verifying';
        cb(null, p, sha);
      });
    }
    tryNext(null);
  };

  /* ---------- 3. 解压 ---------- */

  function psQuote(p) {
    return "'" + String(p).replace(/'/g, "''") + "'";
  }

  TBUpdate.extract = function (zipPath, cb) {
    if (!node) return cb(new Error('未启用联网组件'));
    var stage = node.path.join(node.os.tmpdir(), 'eutha-toolbox-stage-' + Date.now());
    try { node.fs.mkdirSync(stage, { recursive: true }); } catch (e) {}
    var cmd = '$ErrorActionPreference="Stop"; Expand-Archive -LiteralPath ' + psQuote(zipPath) +
      ' -DestinationPath ' + psQuote(stage) + ' -Force';
    node.cp.execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', cmd],
      { windowsHide: true, timeout: 120000 }, function (err, stdout, stderr) {
        if (err) return cb(new Error('解压失败: ' + (stderr || err.message).slice(0, 200)));
        cb(null, stage);
      });
  };

  /* ---------- 4. 覆盖安装 ---------- */

  function copyTree(src, dst, skip) {
    node.fs.mkdirSync(dst, { recursive: true });
    node.fs.readdirSync(src).forEach(function (name) {
      if (skip && skip.indexOf(name) >= 0) return;
      var s = node.path.join(src, name);
      var d = node.path.join(dst, name);
      var st;
      try { st = node.fs.statSync(s); } catch (e) { return; }
      if (st.isDirectory()) copyTree(s, d, skip);
      else {
        try {
          var buf = node.fs.readFileSync(s);
          node.fs.writeFileSync(d, buf);
        } catch (e) { throw new Error('写入失败: ' + name + ' — ' + e.message); }
      }
    });
  }

  TBUpdate.install = function (stageDir, targetDir, cb) {
    if (!node) return cb(new Error('未启用联网组件'));
    TBUpdate.state = 'installing';
    // zip 里可能多套了一层目录
    var root = stageDir;
    try {
      var entries = node.fs.readdirSync(stageDir);
      if (entries.length === 1) {
        var only = node.path.join(stageDir, entries[0]);
        if (node.fs.statSync(only).isDirectory()) root = only;
      }
    } catch (e) {
      return cb(new Error('解压目录读不到'));
    }
    if (!node.fs.existsSync(node.path.join(root, 'CSXS')) && !node.fs.existsSync(node.path.join(root, 'index.html'))) {
      return cb(new Error('压缩包结构不对（找不到 index.html / CSXS）'));
    }
    try {
      copyTree(root, targetDir, ['cache', 'install.bat']); // 运行缓存与本机安装器不覆盖
      TBUpdate.state = 'done';
      cb(null);
    } catch (e) {
      TBUpdate.state = 'error';
      cb(e);
    }
  };

  /* ---------- 一步到位 ---------- */

  TBUpdate.updateNow = function (meta, targetDir, hooks, cb) {
    hooks = hooks || {};
    TBUpdate.download(meta, hooks.onProgress, function (err, zip) {
      if (err) return cb(err);
      if (hooks.onStage) hooks.onStage('extract');
      TBUpdate.extract(zip, function (err2, stage) {
        if (err2) return cb(err2);
        if (hooks.onStage) hooks.onStage('install');
        TBUpdate.install(stage, targetDir, function (err3) {
          try { node.fs.unlinkSync(zip); } catch (e) {}
          try { node.fs.rmSync(stage, { recursive: true, force: true }); } catch (e) {}
          cb(err3 || null);
        });
      });
    });
  };

  TBUpdate.util = { cmpVersion: cmpVersion, humanSize: humanSize };

  global.TBUpdate = TBUpdate;
})(typeof window !== 'undefined' ? window : globalThis);
