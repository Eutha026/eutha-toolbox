/* 插件收纳工具箱 · 纯函数层
   面板与 node 自测共用（node 里用 require，CEP 里挂到 window.TBCore） */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.TBCore = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : null), function () {
  'use strict';

  /* ---------------- 基础 ---------------- */

  /* CEP 的 getSystemPath 返回 file:///C:/... 形式的 URL，统一转原生路径 */
  function norm(p) {
    p = String(p == null ? '' : p).trim();
    if (/^file:\/\//i.test(p)) {
      p = p.replace(/^file:\/\//i, '');
      try { p = decodeURIComponent(p); } catch (e) {}
    }
    p = p.replace(/\\/g, '/').replace(/\/+$/, '');
    if (/^\/[A-Za-z]:/.test(p)) p = p.slice(1);
    return p;
  }

  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  function match(name, group, q) {
    q = String(q == null ? '' : q).trim().toLowerCase();
    if (!q) return true;
    return (String(name) + ' ' + String(group == null ? '' : group)).toLowerCase().indexOf(q) >= 0;
  }

  function isScript(name) { return /\.jsx$/i.test(String(name || '')); }

  function baseName(p) {
    p = norm(p);
    var i = p.lastIndexOf('/');
    return i < 0 ? p : p.slice(i + 1);
  }

  function stripExt(name) { return String(name || '').replace(/\.jsx$/i, ''); }

  /* ---------------- 本地化 token ---------------- */

  /* Adobe 面板名里常有未解析的本地化 token，如 %DL_LIBRARIES_PANEL_NAME% */
  var TOKENS = {
    'DL_LIBRARIES_PANEL_NAME': '库（CC Libraries）',
    'CCX_START_APP_NAME': '开始',
    'LIBRARIES_PANEL_NAME': '库（CC Libraries）'
  };

  function tokenOf(name) {
    var m = /^%([A-Za-z0-9_]+)%$/.exec(String(name || '').trim());
    return m ? m[1] : '';
  }

  /* 只有 %TOKEN% 形态才当 token；纯英文名要原样保留（否则 Overlord 这类会被丢掉） */
  function resolveName(name) {
    var s = String(name == null ? '' : name).trim();
    var t = tokenOf(s);
    if (!t) return s;
    return TOKENS[t] || t;
  }

  /* ---------------- CEP 清单解析（纯正则，不依赖 DOMParser，可在 node 里测） ---------------- */

  function attr(xml, name) {
    var m = new RegExp(name + '\\s*=\\s*"([^"]*)"', 'i').exec(xml);
    return m ? m[1] : '';
  }

  function tag(xml, name) {
    var m = new RegExp('<' + name + '\\b[^>]*>([\\s\\S]*?)</' + name + '>', 'i').exec(xml);
    return m ? m[1].trim() : '';
  }

  /* 返回 null 表示"这不是一个能在 Illustrator 里停靠的面板" */
  function parseManifest(xml) {
    if (!xml || typeof xml !== 'string') return null;
    if (!/<ExtensionManifest\b/i.test(xml)) return null;
    if (!/<Host\b[^>]*\bName\s*=\s*["']ILST["']/i.test(xml)) return null;

    var ids = [];
    /* 先去掉 <ExtensionList>：里面的 <Extension .../> 是自闭合声明，
       正则若从它开始会把后面真正的 DispatchInfo 块一起吞掉、取错 Id */
    var body0 = xml.replace(/<ExtensionList\b[\s\S]*?<\/ExtensionList>/gi, ' ');
    var re = /<Extension\b([^>]*)>([\s\S]*?)<\/Extension>/gi, m;
    while ((m = re.exec(body0))) {
      var attrsTxt = m[1], body1 = m[2];
      if (/\/\s*$/.test(attrsTxt)) continue;          /* 自闭合，跳过 */
      if (!/<Type\b[^>]*>\s*Panel\s*<\/Type>/i.test(body1)) continue;
      var id = attr(attrsTxt, 'Id');
      if (id) ids.push(id);
    }
    if (!ids.length) return null;

    /* 根节点可能带 <?xml ?> 声明，必须精确取 <ExtensionManifest ...> 这一段 */
    var rootTag = /<ExtensionManifest\b[^>]*>/i.exec(xml);
    var head = rootTag ? rootTag[0] : xml.slice(0, xml.indexOf('>') + 1);
    var bundleId = attr(head, 'ExtensionBundleId');
    var bundleName = attr(head, 'ExtensionBundleName');

    /* 面板菜单名：优先 <Menu>，它可能是未解析的本地化 token */
    var menu = '';
    var menuRe = /<Menu\b[^>]*>([\s\S]*?)<\/Menu>/gi, mm;
    while ((mm = menuRe.exec(xml))) {
      var t = mm[1].replace(/<[^>]+>/g, '').trim();
      if (t) { menu = t; break; }
    }

    return { ids: ids, menu: menu, bundle: bundleId || bundleName, name: bundleName };
  }

  /* 显示名：菜单名 > token 翻译 > bundle 名 > 目录名（任何一步都不丢条目） */
  function pickName(raw, bundle, dirName, tokens) {
    tokens = tokens || TOKENS;
    var s = String(raw == null ? '' : raw).trim();
    var tk = tokenOf(s);
    if (tk) {
      var friendly = tokens[tk.toUpperCase()];
      if (friendly) return friendly;
      s = '';
    }
    if (s) return s;
    var b = String(bundle || '');
    if (b && b.charAt(0) !== '%') return b;
    return String(dirName || '');
  }

  /* 扫描已装面板
     opts = { dirs, readDir(dir)->{ok,data,msg}, readText(p)->{ok,data,msg},
              tokens, showAdobe, selfId, fallback } */
  function scanExtensions(opts) {
    opts = opts || {};
    var tokens = opts.tokens || TOKENS;
    var found = [], seen = {}, errors = [], log = [];

    (opts.dirs || []).forEach(function (base) {
      var r;
      try { r = opts.readDir(base); } catch (e) { r = { ok: false, msg: e.message }; }
      if (!r || !r.ok) {
        /* 目录不存在是常态（三个候选根目录往往只有一个存在），只记日志不报错 */
        log.push('\u2717 ' + base + ' (' + ((r && r.msg) || '不可读') + ')');
        return;
      }
      log.push('\u2713 ' + base + ' \u2014 ' + r.data.length + ' 项');

      r.data.forEach(function (dirName) {
        var dir = base + '/' + dirName;
        var xml = null;
        var tries = ['CSXS/manifest.xml', 'csxs/manifest.xml', 'CSXS/Manifest.xml'];
        for (var i = 0; i < tries.length; i++) {
          var t = null;
          try { t = opts.readText(dir + '/' + tries[i]); } catch (e) { t = null; }
          if (t && t.ok) { xml = t.data; break; }
        }
        if (!xml) return;

        var info = parseManifest(xml);
        if (!info) return;

        var id = info.ids[0];
        if (!id || id === opts.selfId) return;

        var key = String(info.bundle || id).toLowerCase();
        if (seen[key]) return;
        if (!opts.showAdobe && key.indexOf('com.adobe.') === 0) return;
        seen[key] = 1;

        found.push({
          id: id,
          name: pickName(info.menu, info.bundle, dirName, tokens),
          tag: dirName
        });
      });
    });

    if (!found.length && opts.fallback && opts.fallback.length) {
      found = opts.fallback.map(function (x) {
        return { id: x.id, name: x.name, tag: '\u515c\u5e95' };
      });
    }
    log.push('\u2192 可停靠面板 ' + found.length + ' 个');
    return { list: found, errors: errors, log: log };
  }

  /* 扫描脚本目录：一层子目录 = 一个分组 */
  function scanScripts(root, readDir) {
    var list = [], errors = [];
    var r;
    try { r = readDir(root); } catch (e) { r = { ok: false, msg: e.message }; }
    if (!r || !r.ok) {
      /* 目录还没建是常态（第一次用插件），不要刷红报错，交给面板提示选目录 */
      return { list: list, errors: errors, missing: true, msg: (r && r.msg) || '不可读' };
    }
    var names = (r.data || []).slice().sort(function (a, b) {
      return String(a).localeCompare(String(b));
    });
    names.forEach(function (name) {
      name = String(name);
      if (isScript(name)) {
        list.push({ name: stripExt(name), path: root + '/' + name, group: '' });
        return;
      }
      var sub = null;
      try { sub = readDir(root + '/' + name); } catch (e) { sub = null; }
      if (!sub || !sub.ok) return;
      (sub.data || []).slice().sort().forEach(function (n2) {
        n2 = String(n2);
        if (isScript(n2)) list.push({ name: stripExt(n2), path: root + '/' + name + '/' + n2, group: name });
      });
    });
    return { list: list, errors: errors };
  }

  return {
    norm: norm,
    esc: esc,
    match: match,
    isScript: isScript,
    baseName: baseName,
    stripExt: stripExt,
    TOKENS: TOKENS,
    tokenOf: tokenOf,
    resolveName: resolveName,
    attr: attr,
    tag: tag,
    parseManifest: parseManifest,
    pickName: pickName,
    scanExtensions: scanExtensions,
    scanScripts: scanScripts
  };
});
