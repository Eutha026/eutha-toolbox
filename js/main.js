/* 插件收纳工具箱 · CEP 面板
   By Eutha & 大肥鱼施工队 */
var APP_VERSION = '0.10.0';
(function () {
  'use strict';

  var cep = window.__adobe_cep__ || null;
  var fs  = (window.cep && window.cep.fs) ? window.cep.fs : null;

  var LS_ROOT = 'toolbox.root';
  var DEFAULT_ROOT = 'D:/AIToolbox/scripts';

  /* 纯函数统一放在 core.js：面板与 node 自测共用同一份实现 */
  var TB = (typeof window !== 'undefined' && window.TBCore) || null;
  if (!TB) throw new Error('core.js 没有加载');
  var TOKENS = TB.TOKENS;

  /* 是否列出 Adobe 自带面板（它们本来就在窗口菜单里，默认不列） */
  var SHOW_ADOBE = false;

  /* 扫描失败时的兜底：至少保证已知面板可用 */
  var FALLBACK_EXT = [
    { id: 'com.overlord.panel', name: 'Overlord（Ai↔Ae 互通）', tag: '内置' }
  ];

  var state = {
    root: safeGet(LS_ROOT) || DEFAULT_ROOT,
    ext: [],
    scripts: [],
    errors: [],
    q: ''
  };

  /* ---------------- 基础工具 ---------------- */
  function safeGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function safeSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }

  function norm(p) { return TB.norm(p); }

  function readDir(dir) {
    if (!fs) return { ok: false, msg: 'CEP fs 不可用' };
    try {
      var r = fs.readdir(norm(dir));
      if (!r || r.err !== 0) return { ok: false, msg: (r && r.err) ? ('err=' + r.err) : '读取失败' };
      return { ok: true, data: r.data || [] };
    } catch (e) { return { ok: false, msg: e.message }; }
  }

  function readText(path) {
    if (!fs) return { ok: false, msg: 'CEP fs 不可用' };
    try {
      var r = fs.readFile(norm(path));
      if (!r || r.err !== 0) return { ok: false, msg: (r && r.err) ? ('err=' + r.err) : '读取失败' };
      return { ok: true, data: r.data || '' };
    } catch (e) { return { ok: false, msg: e.message }; }
  }

  function sysPath(kind) {
    try {
      if (cep && cep.getSystemPath) {
        var v = cep.getSystemPath(kind);
        if (v) return String(v);
      }
    } catch (e) {}
    return '';
  }

  function isScript(name) { return /\.(jsx|jsxbin)$/i.test(name); }
  function stripExt(name) { return name.replace(/\.(jsx|jsxbin)$/i, ''); }

  /* ---------------- 扩展扫描 ---------------- */
  function extDirs() {
    var dirs = [];
    var seen = {};
    function add(p) {
      if (!p) return;
      p = norm(p);
      if (seen[p.toLowerCase()]) return;
      seen[p.toLowerCase()] = 1;
      dirs.push(p);
    }

    /* 最可靠：面板自己就装在这个目录里，直接削掉自己的文件夹名 */
    var self = sysPath('extension');
    if (self) add(String(self).replace(/[\\/][^\\/]+$/, ''));

    var ud = sysPath('userData');       /* C:/Users/<u>/AppData/Roaming */
    if (ud) add(ud + '/Adobe/CEP/extensions');

    var home = '';
    try {
      var r = fs && fs.getUsersHomeDirectory && fs.getUsersHomeDirectory();
      if (r && r.err === 0 && r.data) home = norm(r.data);
    } catch (e) {}
    if (home) add(home + '/AppData/Roaming/Adobe/CEP/extensions');

    add('C:/Program Files (x86)/Common Files/Adobe/CEP/extensions');
    add('C:/Program Files/Common Files/Adobe/CEP/extensions');
    return dirs;
  }

  function parseManifest(xml) {
    try {
      var doc = new DOMParser().parseFromString(xml, 'text/xml');
      if (!doc || doc.getElementsByTagName('parsererror').length) return null;

      var hosts = [].slice.call(doc.getElementsByTagName('Host'));
      var ilst = hosts.some(function (h) {
        return String(h.getAttribute('Name') || '').toUpperCase() === 'ILST';
      });
      if (!ilst) return null;

      var exts = [].slice.call(doc.getElementsByTagName('Extension'));
      var panelIds = [];
      exts.forEach(function (e) {
        var types = [].slice.call(e.getElementsByTagName('Type'));
        var isPanel = types.some(function (t) {
          return /^\s*Panel\s*$/i.test(t.textContent || '');
        });
        if (isPanel && e.getAttribute('Id')) panelIds.push(e.getAttribute('Id'));
      });
      if (!panelIds.length) return null;

      var menu = '';
      var menus = [].slice.call(doc.getElementsByTagName('Menu'));
      for (var i = 0; i < menus.length; i++) {
        var t = (menus[i].textContent || '').trim();
        // 跳过 <Manifest> 菜单里的二级菜单项，取第一个看起来像面板名的
        if (t && t.length < 40) { menu = t; break; }
      }

      var root = doc.documentElement;
      var bundleId = (root && root.getAttribute('ExtensionBundleId')) || '';
      var bundleName = (root && root.getAttribute('ExtensionBundleName')) || '';

      return { ids: panelIds, menu: menu, bundle: bundleId || bundleName, name: bundleName };
    } catch (e) { return null; }
  }

  function resolveName(raw, bundle, dir) {
    var t = String(raw || '').trim();
    if (t.charAt(0) === '%') {
      var k = t.replace(/%/g, '');
      if (/^[A-Za-z0-9_]+$/.test(k)) {
        var friendly = TOKENS[k.toUpperCase()];
        if (friendly) return friendly;
        return '';                     // 未知 token，宁可不显示
      }
    }
    if (t) return t;
    if (bundle && bundle.indexOf('%') !== 0) return bundle;
    return dir;
  }

  function scanExtensions() {
    var found = [], seen = {}, errors = [], log = [];
    var dirs = extDirs();

    dirs.forEach(function (base) {
      var r = readDir(base);
      if (!r.ok) {
        errors.push(base + ' — ' + r.msg);
        log.push('✗ ' + base + ' (' + r.msg + ')');
        return;
      }
      log.push('✓ ' + base + ' — ' + r.data.length + ' 项');

      r.data.forEach(function (name) {
        var dir = base + '/' + name;
        var xml = null;
        var tries = ['CSXS/manifest.xml', 'csxs/manifest.xml', 'CSXS/Manifest.xml'];
        for (var i = 0; i < tries.length; i++) {
          var t = readText(dir + '/' + tries[i]);
          if (t.ok) { xml = t.data; break; }
        }
        if (!xml) return;

        var info = parseManifest(xml);
        if (!info) return;

        var id = info.ids[0];
        if (!id || id === 'com.eutha.toolbox.panel') return;

        var name2 = resolveName(info.menu, info.bundle, name);
        if (!name2) return;

        var key = String(info.bundle || id).toLowerCase();
        if (seen[key]) return;
        if (!SHOW_ADOBE && key.indexOf('com.adobe.') === 0) return;
        seen[key] = 1;

        found.push({ id: id, name: name2, tag: name });
      });
    });

    log.push('→ 可停靠面板 ' + found.length + ' 个');
    if (!found.length) {
      found = FALLBACK_EXT.map(function (x) { return { id: x.id, name: x.name, tag: '兜底' }; });
    }
    return { list: found, errors: errors, log: log };
  }

  /* ---------------- 脚本扫描 ---------------- */
  function scanScripts(root) {
    var list = [], errors = [];
    var r = readDir(root);
    if (!r.ok) {
      errors.push(root + ' — ' + r.msg);
      return { list: list, errors: errors };
    }

    var names = r.data.slice().sort(function (a, b) { return a.localeCompare(b); });
    names.forEach(function (name) {
      if (isScript(name)) {
        list.push({ name: stripExt(name), path: root + '/' + name, group: '' });
        return;
      }
      var sub = readDir(root + '/' + name);
      if (!sub.ok) return;
      sub.data.slice().sort().forEach(function (n2) {
        if (isScript(n2)) {
          list.push({ name: stripExt(n2), path: root + '/' + name + '/' + n2, group: name });
        }
      });
    });
    return { list: list, errors: errors };
  }

  /* ---------------- 执行 ---------------- */
  function openExtension(id, name) {
    if (!cep) { toast('不在 Illustrator 中运行'); return; }
    try {
      cep.requestOpenExtension(id, '');
      toast('已请求打开：' + name);
    } catch (e) {
      toast('打开失败：' + (e && e.message ? e.message : e));
    }
  }

  function runScript(path, name) {
    if (!cep) { toast('不在 Illustrator 中运行'); return; }
    var p = norm(path);
    var code = '(function(){try{$.evalFile(' + JSON.stringify(p) +
      ');return "OK";}catch(e){return "ERR "+e.message;}})()';
    cep.evalScript(code, function (res) {
      res = String(res == null ? '' : res);
      if (res.indexOf('ERR') === 0) toast('执行出错：' + res.slice(4));
      else if (res.indexOf('EvalScript error') === 0) toast('执行出错：脚本语法或路径有问题');
      else toast('已执行：' + name);
    });
  }

  /* ---------------- 渲染 ---------------- */
  var elList, elRoot, elQ, elToast;

  function esc(s) { return TB.esc(s); }

  function match(name, group) { return TB.match(name, group, state.q); }

  function render() {
    var html = '';
    var total = 0;

    var exts = state.ext.filter(function (x) { return match(x.name, x.tag); });
    if (exts.length) {
      total += exts.length;
      html += '<div class="sec"><div class="sec-head">已装面板 <span class="cnt">' +
        exts.length + '</span></div>';
      exts.forEach(function (x) {
        html += '<div class="row" data-kind="ext" data-id="' + esc(x.id) +
          '" data-name="' + esc(x.name) + '">' +
          '<span class="ico ext">▣</span>' +
          '<span class="txt">' + esc(x.name) + '</span></div>';
      });
      html += '</div>';
    }

    var groups = {};
    state.scripts.forEach(function (s) {
      if (!match(s.name, s.group)) return;
      var g = s.group || '';
      (groups[g] = groups[g] || []).push(s);
    });

    Object.keys(groups).sort().forEach(function (g) {
      var arr = groups[g];
      total += arr.length;
      html += '<div class="sec"><div class="sec-head">' + (g ? esc(g) : '脚本') +
        ' <span class="cnt">' + arr.length + '</span></div>';
      arr.forEach(function (s) {
        html += '<div class="row" data-kind="jsx" data-path="' + esc(s.path) +
          '" data-name="' + esc(s.name) + '">' +
          '<span class="ico jsx">⌘</span>' +
          '<span class="txt">' + esc(s.name) + '</span></div>';
      });
      html += '</div>';
    });

    if (state.errors.length) {
      html += '<div class="err">' + state.errors.map(esc).join('<br>') + '</div>';
    }
    if (state.diag && state.diag.length) {
      html += '<div class="diag">' + state.diag.map(esc).join('<br>') + '</div>';
    }
    if (!total) {
      html += '<div class="empty">没有找到可运行的项目<br>' +
        '<span style="font-size:11px">把 .jsx 放进脚本目录，点「刷新」</span></div>';
    }

    elList.innerHTML = html;
  }

  function toast(msg) {
    elToast.textContent = msg;
    elToast.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { elToast.classList.remove('show'); }, 2200);
  }

  /* ---------------- 交互 ---------------- */
  function rescan() {
    var e = scanExtensions();
    var s = scanScripts(state.root);

    state.ext = e.list;
    state.errors = e.errors.concat(s.errors);
    state.diag = e.log || [];
    state.scripts = s.list;

    safeSet(LS_ROOT, state.root);
    elRoot.textContent = state.root;
    elRoot.title = state.root;
    render();
  }

  function chooseRoot() {
    if (!fs || !fs.showOpenDialog) { toast('当前环境不支持选择目录'); return; }
    try {
      var r = fs.showOpenDialog(false, true, '选择脚本目录', norm(state.root));
      if (r && r.err === 0 && r.data && r.data.length) {
        state.root = norm(r.data[0]);
        rescan();
      }
    } catch (e) { toast('选择失败：' + e.message); }
  }

  /* ---------------- 更新 ----------------
     走 js/update.js：查 version.json → 比版本 → 下载 zip → 校验 sha256 → 覆盖自身。
     没有 node 集成时只提示，不报错。 */
  var Upd = (typeof window !== 'undefined' && window.TBUpdate) || null;
  var pendingMeta = null;

  function paintVersion() {
    var v = document.getElementById('ver');
    if (v) v.textContent = 'v' + APP_VERSION;
  }

  function updMsg(msg, cls) {
    var n = document.getElementById('updMsg');
    if (!n) return;
    n.textContent = msg || '';
    n.className = 'upd-msg' + (cls ? ' ' + cls : '');
  }

  function selfDir() {
    try {
      var api = window.__adobe_cep__;
      if (api && api.getSystemPath) return norm(api.getSystemPath('extension'));
    } catch (e) {}
    return '';
  }

  function doCheck(silent) {
    if (!Upd || !Upd.NODE) {
      if (!silent) updMsg('更新需要联网组件（--enable-nodejs）', 'warn');
      return;
    }
    if (!silent) updMsg('检查中…');
    Upd.check(APP_VERSION, function (err, meta, hasNew) {
      if (err) { updMsg(err.message || '检查失败', 'warn'); return; }
      if (!hasNew) { updMsg('已是最新 v' + APP_VERSION, 'ok'); return; }
      pendingMeta = meta;
      updMsg('发现 v' + meta.version, 'warn');
      var btn = document.getElementById('btn-upd');
      if (btn) btn.textContent = '更新到 v' + meta.version;
    });
  }

  function doUpdate(meta) {
    var dir = selfDir();
    if (!dir) { toast('定位不到扩展目录'); return; }
    var btn = document.getElementById('btn-upd');
    if (btn) btn.disabled = true;
    Upd.updateNow(meta, dir, {
      onProgress: function (got, total) {
        updMsg(total ? ('下载 ' + Math.round(got / total * 100) + '%') : ('下载 ' + got + ' 字节'));
      },
      onStage: function (st) {
        if (st === 'extract') updMsg('解压中…');
        else if (st === 'install') updMsg('安装中…');
      }
    }, function (err) {
      if (btn) btn.disabled = false;
      if (err) { updMsg(err.message || '更新失败', 'warn'); return; }
      pendingMeta = null;
      updMsg('已更新到 v' + meta.version + '，请重启 Illustrator', 'ok');
      toast('更新完成，重启 Illustrator 后生效');
    });
  }

  function initUpdate() {
    paintVersion();
    var btn = document.getElementById('btn-upd');
    if (!btn) return;
    btn.addEventListener('click', function () {
      if (pendingMeta) doUpdate(pendingMeta); else doCheck(false);
    });
    if (Upd && Upd.NODE) setTimeout(function () { doCheck(true); }, 1500);
  }

  function bind() {
    elList.addEventListener('click', function (ev) {
      var row = ev.target;
      while (row && row !== elList && !row.getAttribute('data-kind')) row = row.parentNode;
      if (!row || row === elList) return;

      var kind = row.getAttribute('data-kind');
      var name = row.getAttribute('data-name') || '';

      if (kind === 'ext') openExtension(row.getAttribute('data-id'), name);
      else if (kind === 'jsx') runScript(row.getAttribute('data-path'), name);
    });

    document.getElementById('btn-refresh').addEventListener('click', rescan);
    document.getElementById('btn-root').addEventListener('click', chooseRoot);

    elQ.addEventListener('input', function () {
      state.q = elQ.value.trim();
      render();
    });
  }

  /* ---------------- 启动 ---------------- */
  function init() {
    elList = document.getElementById('list');
    elRoot = document.getElementById('root-label');
    elQ = document.getElementById('q');
    elToast = document.getElementById('toast');

    initUpdate();

    if (!cep) {
      elList.innerHTML = '<div class="empty">请在 Illustrator 中打开此面板<br>' +
        '<span style="font-size:11px">窗口 &gt; 扩展功能 &gt; 插件收纳工具箱</span></div>';
      return;
    }
    if (!fs) {
      elList.innerHTML = '<div class="err">CEP 文件系统不可用，无法扫描目录。</div>';
      return;
    }

    bind();
    rescan();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
