/* 插件收纳工具箱 · 一致性自测（node tests/smoke.js）
   校验：manifest 结构、四处版本号一致、水印格式、脚本引用顺序、version.json 字段 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const rd = (p) => fs.readFileSync(path.join(ROOT, p), 'utf-8');

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  PASS ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra ? '  ' + extra : '')); }
}

const manifest = rd('CSXS/manifest.xml');
const html = rd('index.html');
const main = rd('js/main.js');
const ver = JSON.parse(rd('version.json'));

console.log('[1] manifest');
ok('BundleId', /ExtensionBundleId="com\.eutha\.toolbox"/.test(manifest));
ok('面板名 = 插件收纳工具箱', /ExtensionBundleName="插件收纳工具箱"/.test(manifest));
ok('菜单名 = 插件收纳工具箱', /<Menu>插件收纳工具箱<\/Menu>/.test(manifest));
ok('宿主 ILST', /<Host Name="ILST"/.test(manifest));
ok('可停靠 Panel', /<Type>Panel<\/Type>/.test(manifest));
ok('启用 nodejs', /--enable-nodejs/.test(manifest));

console.log('[2] 版本号四处一致');
const v = ver.version;
ok('version.json', /^\d+\.\d+\.\d+$/.test(v), v);
ok('manifest BundleVersion', manifest.includes(`ExtensionBundleVersion="${v}"`));
ok('manifest Extension Version', manifest.includes(`<Extension Id="com.eutha.toolbox.panel" Version="${v}"`));
ok('main.js APP_VERSION', main.includes(`var APP_VERSION = '${v}'`));
ok('index.html #ver', html.includes(`<span id="ver" class="ver">v${v}</span>`));

console.log('[3] 水印');
const short = v.split('.').slice(0, 2).join('.');
ok('页脚水印格式', html.includes(`By Eutha &amp; 大肥鱼施工队 · ver ${short}`), `期望 ver ${short}`);
ok('水印在页脚之后', html.lastIndexOf('class="sig"') > html.indexOf('id="foot"'));

console.log('[4] 脚本引用顺序（core → update → main）');
const iCore = html.indexOf('js/core.js');
const iUpd = html.indexOf('js/update.js');
const iMain = html.indexOf('js/main.js');
ok('三个脚本都在', iCore > 0 && iUpd > 0 && iMain > 0);
ok('core 在最前', iCore < iUpd && iUpd < iMain);

console.log('[5] version.json 字段齐全');
['version', 'name', 'zip', 'sha256', 'size', 'pubDate'].forEach(function (k) {
  ok('字段 ' + k, Object.prototype.hasOwnProperty.call(ver, k));
});
ok('zip 指向 Release 最新包', /\/releases\/latest\/download\//.test(ver.zip), ver.zip);
ok('面板名与 manifest 一致', ver.name === '插件收纳工具箱', ver.name);

console.log('');
if (fail) { console.log(`结果：${pass} 项通过，${fail} 项失败`); process.exit(1); }
console.log(`ALL PASS（${pass} 项）`);
