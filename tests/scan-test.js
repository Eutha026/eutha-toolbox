/* 扫描逻辑自测：用假 fs 走 TB.scanExtensions / TB.scanScripts
   跑法：node tests/scan-test.js   （退出码 0 = 全过） */
'use strict';

var TB = require('../js/core.js');

var pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + name); }
  else { fail++; console.log('  \u2717 ' + name + (extra ? '  \u2190 ' + extra : '')); }
}
function eq(a, b, name) { ok(a === b, name, 'got=' + JSON.stringify(a) + ' want=' + JSON.stringify(b)); }

/* ---------- 假文件系统 ---------- */
function mkfs(tree) {
  return {
    readDir: function (dir) {
      var k = normKey(dir);
      if (!(k in tree)) return { ok: false, msg: 'no such dir' };
      if (tree[k] === null) return { ok: false, msg: 'EACCES' };
      return { ok: true, data: Object.keys(tree[k]) };
    },
    readText: function (path) {
      var k = normKey(path);
      for (var dir in tree) {
        if (tree[dir] && tree[dir]['' + k.split('/').slice(-3).join('/')] !== undefined) { /* noop */ }
      }
      var f = files[k];
      return f === undefined ? { ok: false, msg: 'ENOENT' } : { ok: true, data: f };
    }
  };
}
function normKey(p) { return String(p).replace(/\\/g, '/').replace(/\/+$/, ''); }
var files = {};

function reset() { files = {}; }

function manifest(o) {
  o = o || {};
  var hosts = o.hosts || ['ILST'];
  var bundle = o.bundle || 'com.test.panel';
  var extId = o.extId || 'x.panel';
  var type = o.type || 'Panel';
  var menu = o.menu === undefined ? 'Test Panel' : o.menu;
  return '<?xml version="1.0" encoding="UTF-8"?>\n'
    + '<ExtensionManifest Version="6.0" ExtensionBundleId="' + bundle + '"'
    + ' ExtensionBundleName="' + (o.bundleName || 'Test') + '">\n'
    + '  <ExtensionList><Extension Id="' + extId + '" Version="1.0"/>' + (o.secondExt || '') + '</ExtensionList>\n'
    + '  <ExecutionEnvironment><HostList>\n'
    + hosts.map(function (h) { return '    <Host Name="' + h + '" Version="[24.0,99.9]"/>'; }).join('\n')
    + '\n  </HostList></ExecutionEnvironment>\n'
    + '  <DispatchInfoList>\n'
    + '    <Extension Id="' + extId + '">\n'
    + '      <DispatchInfo><UI><Type>' + type + '</Type>'
    + (menu === null ? '' : '<Menu>' + menu + '</Menu>')
    + '</UI></DispatchInfo>\n'
    + '    </Extension>\n'
    + '  </DispatchInfoList>\n'
    + '</ExtensionManifest>';
}

/* ---------- 1. parseManifest ---------- */
console.log('[1] parseManifest');
var m1 = TB.parseManifest(manifest({ menu: 'Overlord', bundle: 'Overlord' }));
ok(!!m1, '合法 ILST+Panel 清单可解析');
eq(m1 && m1.ids[0], 'x.panel', '取到扩展 Id');
eq(m1 && m1.bundle, 'Overlord', '带 <?xml?> 声明也能取到 ExtensionBundleId');
eq(m1 && m1.menu, 'Overlord', '取到 <Menu> 文本');

ok(TB.parseManifest(manifest({ hosts: ['PS'] })) === null, '非 ILST 宿主被拒');
ok(TB.parseManifest(manifest({ type: 'ModalDialog' })) === null, '只有 ModalDialog 不算面板');
ok(TB.parseManifest('not xml') === null, '垃圾文本返回 null');
ok(TB.parseManifest('') === null, '空串返回 null');

/* ---------- 2. pickName ---------- */
console.log('[2] pickName');
eq(TB.pickName('%DL_LIBRARIES_PANEL_NAME%', 'com.adobe.x', 'dir'), '库（CC Libraries）', '已知 token 翻译');
eq(TB.pickName('%WEIRD_TOKEN%', 'com.test.bundle', 'dir'), 'com.test.bundle', '未知 token 退回 bundle 名（不再丢条目）');
eq(TB.pickName('', '', 'folder'), 'folder', '全空退回目录名');
eq(TB.pickName('Overlord', 'Overlord', 'Overlord'), 'Overlord', '纯英文名原样保留');

/* ---------- 3. scanExtensions ---------- */
console.log('[3] scanExtensions');
reset();
files['/ext/good/CSXS/manifest.xml'] = manifest({ menu: '好的面板', bundle: 'com.good' });
files['/ext/psonly/CSXS/manifest.xml'] = manifest({ hosts: ['PS'], bundle: 'com.ps' });
files['/ext/dialog/CSXS/manifest.xml'] = manifest({ bundle: 'com.dialog', extId: 'd.modal', type: 'ModalDialog' });
files['/ext/lib/CSXS/manifest.xml'] = manifest({ menu: '%DL_LIBRARIES_PANEL_NAME%', bundle: 'com.adobe.DesignLibraries.angular.2015.1' });
files['/ext/self/CSXS/manifest.xml'] = manifest({ menu: '我自己', bundle: 'com.eutha.toolbox', extId: 'com.eutha.toolbox.panel' });
files['/ext/dup/CSXS/manifest.xml'] = manifest({ menu: '重复的', bundle: 'com.good' });
files['/ext/empty/readme.txt'] = 'x';
files['/ext/broken/CSXS/manifest.xml'] = '<xml>坏了';

var tree = {
  '/ext': {
    good: 1, psonly: 1, dialog: 1, lib: 1, self: 1, dup: 1, empty: 1, broken: 1
  }
};
var fs = mkfs(tree);
var r = TB.scanExtensions({
  dirs: ['/ext', '/missing'],
  readDir: fs.readDir,
  readText: fs.readText,
  selfId: 'com.eutha.toolbox.panel',
  showAdobe: false
});

eq(r.list.length, 1, '只留下 1 个真正可停靠的面板');
eq(r.list[0] && r.list[0].name, '好的面板', '名字正确');
eq(r.list[0] && r.list[0].tag, 'good', 'tag 是目录名');
eq(r.errors.length, 0, '缺目录/坏清单不产生 error（只进日志）');
ok(r.log.some(function (l) { return l.indexOf('/missing') >= 0; }), '缺目录写进日志');

var r2 = TB.scanExtensions({
  dirs: ['/ext'], readDir: fs.readDir, readText: fs.readText,
  selfId: 'com.eutha.toolbox.panel', showAdobe: true
});
eq(r2.list.length, 2, 'showAdobe=true 时多出 Adobe 面板');
eq(r2.list.filter(function (x) { return x.name === '库（CC Libraries）'; }).length, 1, 'Adobe token 名翻译且按 bundle 去重');

var r3 = TB.scanExtensions({
  dirs: ['/nothing-here'], readDir: fs.readDir, readText: fs.readText,
  fallback: [{ id: 'com.overlord.panel', name: 'Overlord（Ai↔Ae 互通）' }]
});
eq(r3.list.length, 1, '一个都没扫到时用兜底');
eq(r3.list[0].tag, '兜底', '兜底项带标记');

/* ---------- 4. scanScripts ---------- */
console.log('[4] scanScripts');
reset();
files['/scripts/b.jsx'] = '// b';
files['/scripts/a.jsx'] = '// a';
files['/scripts/notes.txt'] = 'x';
files['/scripts/sub/c.jsx'] = '// c';
files['/scripts/sub/deep/d.jsx'] = '// d';
tree = { '/scripts': { 'a.jsx': 1, 'b.jsx': 1, 'notes.txt': 1, sub: 1 }, '/scripts/sub': { 'c.jsx': 1, deep: 1 }, '/scripts/sub/deep': { 'd.jsx': 1 } };
fs = mkfs(tree);
var s = TB.scanScripts('/scripts', fs.readDir);
eq(s.list.length, 3, '根目录 2 个 + 子目录 1 个，深层与 txt 忽略');
eq(s.list[0].name, 'a', '根目录脚本有序');
eq(s.list.filter(function (x) { return x.group === 'sub'; }).length, 1, '子目录脚本带分组名');
eq(s.errors.length, 0, '正常目录无错误');

var s2 = TB.scanScripts('/nowhere', fs.readDir);
eq(s2.errors.length, 0, '目录不存在不算错误');
eq(s2.missing, true, '目录不存在标记 missing');
eq(s2.list.length, 0, '目录不存在返回空列表');

/* ---------- 5. 其它纯函数 ---------- */
console.log('[5] 纯函数');
eq(TB.norm('file:///C:/Users/a/'), 'C:/Users/a', 'file:// URL 归一');
eq(TB.stripExt('foo.JSX'), 'foo', '扩展名大小写不敏感');
eq(TB.match('新建预设1', '', '预设'), true, '中文模糊匹配');
eq(TB.match('abc', 'grp', 'zzz'), false, '不匹配返回 false');
eq(TB.esc('<a&">'), '&lt;a&amp;&quot;&gt;', '转义');

console.log('\n' + (fail === 0 ? 'ALL PASS' : fail + ' FAILED') + '  (' + pass + ' passed)');
process.exit(fail === 0 ? 0 : 1);
