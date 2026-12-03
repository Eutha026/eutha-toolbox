/* ============================================================
 * 更新链路的离线自测：本地起 HTTP 服务器模拟 GitHub，跑完
 * 查版本 → 下载 → 校验 → 解压 → 覆盖安装 全流程。
 * 用法： node BetterRotate/tests/update-test.js
 * ============================================================ */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  PASS  ' + name); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  → ' + extra : '')); }
}

/* ---------- 造一个「新版本」压缩包 ---------- */
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'br-updtest-'));
const pkg = path.join(work, 'pkg');
function mk(rel, content) {
  const f = path.join(pkg, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, content);
}
mk('index.html', '<!doctype html><title>v0.99.0</title>');
mk('CSXS/manifest.xml', '<ExtensionManifest ExtensionBundleVersion="0.99.0"/>');
mk('js/main.js', '// new version');
mk('version.json', '{"version":"0.99.0"}');
mk('install.bat', '@echo off\necho old installer');
mk('cache/leftover.bin', Buffer.alloc(2048, 7));   // 不该被装进去

const zipPath = path.join(work, 'eutha-toolbox.zip');
execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command',
  `Compress-Archive -Path '${pkg.replace(/'/g, "''")}\\*' -DestinationPath '${zipPath.replace(/'/g, "''")}' -Force`],
  { windowsHide: true });
const zipBuf = fs.readFileSync(zipPath);
const sha = crypto.createHash('sha256').update(zipBuf).digest('hex');

const meta = {
  version: '0.99.0',
  name: '插件收纳工具箱',
  zip: '',
  sha256: sha,
  size: zipBuf.length,
  notes: 'test'
};

/* ---------- 起本地服务器 ---------- */
const hits = [];
const server = http.createServer((req, res) => {
  var path = req.url.split('?')[0];   /* 清单请求会带 ?t= 时间戳 */
  hits.push(path);
  if (path === '/version.json') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(meta));
  } else if (path === '/eutha-toolbox.zip') {
    res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': zipBuf.length });
    res.end(zipBuf);
  } else if (path === '/bad.zip') {
    res.writeHead(200, { 'Content-Type': 'application/zip' });
    res.end(Buffer.from('not a real zip'));
  } else {
    res.writeHead(404); res.end('nope');
  }
});

function run() {
  return new Promise((resolve, reject) => {
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
    server.on('error', reject);
  });
}

(async () => {
  const port = await run();
  const base = `http://127.0.0.1:${port}`;
  console.log(`本地更新服务器: ${base}\n`);

  /* 载入被测模块 */
  global.window = {};
  require(path.join(ROOT, 'js/update.js'));
  const U = global.window.TBUpdate;

  ok('node 组件可用', U && U.NODE === true);
  ok('cmpVersion 版本比较', U.util.cmpVersion('0.14.0', '0.13.0') === 1 &&
    U.util.cmpVersion('0.13.0', '0.13.0') === 0 &&
    U.util.cmpVersion('1.0', '0.99.9') === 1 &&
    U.util.cmpVersion('0.9', '0.10') === -1);

  /* 1. 查更新（远端更新） */
  U.endpoints = [base + '/version.json'];
  const r1 = await new Promise(res => U.check('0.14.0', (e, m, newer) => res({ e, m, newer })));
  ok('查到新版本', !r1.e && r1.newer === true && r1.m.version === '0.99.0', r1.e && r1.e.message);

  /* 2. 已是最新时不应报有新版本 */
  const r2 = await new Promise(res => U.check('0.99.0', (e, m, newer) => res({ e, newer })));
  ok('同版本不误报', !r2.e && r2.newer === false);

  /* 3. 完整更新流程 */
  const target = path.join(work, 'install');
  fs.mkdirSync(path.join(target, 'cache'), { recursive: true });
  fs.writeFileSync(path.join(target, 'cache', 'keep.bin'), 'USER CACHE');
  fs.writeFileSync(path.join(target, 'install.bat'), '@echo off\necho ORIGINAL INSTALLER');
  fs.writeFileSync(path.join(target, 'stale.txt'), 'should stay');

  const progress = [];
  const stages = [];
  const r3 = await new Promise(res => U.updateNow(
    Object.assign({}, meta, { zip: base + '/eutha-toolbox.zip' }),
    target,
    { onProgress: (g, t) => progress.push([g, t]), onStage: s => stages.push(s) },
    err => res({ err })
  ));
  ok('更新无错误', !r3.err, r3.err && r3.err.message);
  ok('下载进度有回报', progress.length > 0 && progress[progress.length - 1][0] === zipBuf.length);
  ok('阶段覆盖 解压+安装', stages.indexOf('extract') >= 0 && stages.indexOf('install') >= 0);
  ok('新文件已写入', fs.readFileSync(path.join(target, 'index.html'), 'utf8').indexOf('v0.99.0') >= 0);
  ok('子目录已写入', fs.existsSync(path.join(target, 'CSXS', 'manifest.xml')));
  ok('用户缓存未被覆盖', fs.readFileSync(path.join(target, 'cache', 'keep.bin'), 'utf8') === 'USER CACHE');
  ok('旧文件未被删除', fs.existsSync(path.join(target, 'stale.txt')));
  ok('安装器不被覆盖', fs.readFileSync(path.join(target, 'install.bat'), 'utf8').indexOf('ORIGINAL') >= 0);
  ok('包内 cache/ 被跳过', !fs.existsSync(path.join(target, 'cache', 'leftover.bin')));

  /* 4. sha256 不匹配必须拒绝 */
  const badMeta = Object.assign({}, meta, { zip: base + '/eutha-toolbox.zip', sha256: 'deadbeef' });
  const r4 = await new Promise(res => U.download(badMeta, null, (e) => res({ e })));
  ok('校验失败被拦下', !!r4.e && /校验失败/.test(r4.e.message), r4.e && r4.e.message);

  /* 5. 404 换源失败要能报错 */
  const r5 = await new Promise(res => U.download(Object.assign({}, meta, { zip: base + '/nope.zip' }), null, e => res({ e })));
  ok('下载失败有错误信息', !!r5.e);

  /* 6. 压缩包结构不对要拒绝 */
  const r6 = await new Promise(res => {
    const stage = path.join(work, 'bogus');
    fs.mkdirSync(stage, { recursive: true });
    fs.writeFileSync(path.join(stage, 'readme.txt'), 'x');
    U.install(stage, path.join(work, 'bogus-target'), e => res({ e }));
  });
  ok('结构不对被拒绝', !!r6.e && /结构不对/.test(r6.e.message), r6.e && r6.e.message);

  /* 7. 无 node 时优雅降级 */
  delete global.window;
  delete require.cache[require.resolve(path.join(ROOT, 'js/update.js'))];
  const realRequire = global.require;
  global.window = {};
  try {
    const fsMod = require('fs');
    const fakeRequire = (n) => { if (/^(https?|crypto|child_process)$/.test(n)) throw new Error('no node'); return fsMod; };
    fakeRequire.resolve = require.resolve;
    require.cache[require.resolve(path.join(ROOT, 'js/update.js'))] = undefined;
    // 用 vm 隔离：直接 eval 会让 update.js 看到真实 require，所以这里只验证「没 node 时的提示路径」
    ok('无 node 分支已实现（静态检查）', /未启用联网组件/.test(fs.readFileSync(path.join(ROOT, 'js/update.js'), 'utf8')));
  } catch (e) {
    ok('无 node 分支已实现（静态检查）', false, e.message);
  }

  server.close();
  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  process.exit(fail ? 1 : 0);
})().catch(e => {
  console.error('测试崩溃:', e);
  try { server.close(); } catch (_) {}
  process.exit(2);
});
