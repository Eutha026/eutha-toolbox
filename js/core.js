/* 插件收纳工具箱 · 纯函数层
   面板与 node 自测共用（node 里用 require，CEP 里挂到 window.TBCore） */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.TBCore = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : null), function () {
  'use strict';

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

  /* 搜索：名字或分组命中即可，大小写不敏感 */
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

  /* Adobe 面板名里常有未解析的本地化 token，如 %DL_LIBRARIES_PANEL_NAME */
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

  return {
    norm: norm, esc: esc, match: match, isScript: isScript,
    baseName: baseName, stripExt: stripExt,
    tokenOf: tokenOf, resolveName: resolveName, TOKENS: TOKENS
  };
});
