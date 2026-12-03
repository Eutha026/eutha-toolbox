/* 插件收纳工具箱 · 纯函数自测（node tests/core-test.js） */
const path = require('path');
const C = require(path.join(__dirname, '..', 'js', 'core.js'));

let pass = 0, fail = 0;
function eq(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log('  PASS ' + name); }
  else { fail++; console.log('  FAIL ' + name + '  期望 ' + JSON.stringify(want) + '  实际 ' + JSON.stringify(got)); }
}
function ok(name, cond, extra) { if (cond) { pass++; console.log('  PASS ' + name); } else { fail++; console.log('  FAIL ' + name + (extra ? '  ' + extra : '')); } }

console.log('[1] norm：cep 给的 file:/// URL 要变成原生路径');
eq('file:///C:/x/y', C.norm('file:///C:/x/y'), 'C:/x/y');
eq('反斜杠', C.norm('C:\\Users\\a\\b'), 'C:/Users/a/b');
eq('尾部斜杠', C.norm('D:/AIToolbox/scripts/'), 'D:/AIToolbox/scripts');
eq('编码字符', C.norm('file:///C:/a%20b/c'), 'C:/a b/c');

console.log('[2] esc：列表是拼 innerHTML 的，必须转义');
eq('尖括号引号', C.esc('<a href="x">&'), '&lt;a href=&quot;x&quot;&gt;&amp;');
eq('普通文本不动', C.esc('更好的旋转'), '更好的旋转');

console.log('[3] match：搜索框大小写不敏感，命中名字或分组');
ok('空关键词全通过', C.match('任意', '组', ''));
ok('名字命中', C.match('Overlord（Ai↔Ae 互通）', '内置', 'overlo'));
ok('分组命中', C.match('hello.jsx', '我的脚本', '我的'));
ok('不命中', C.match('hello.jsx', '默认', 'zzz') === false);

console.log('[4] resolveName：只有 %TOKEN% 才查表，纯英文名原样保留');
eq('已知 token', C.resolveName('%DL_LIBRARIES_PANEL_NAME%'), '库（CC Libraries）');
eq('英文名', C.resolveName('Overlord'), 'Overlord');
eq('中文名', C.resolveName('更好的旋转'), '更好的旋转');
eq('未知 token 退回原名', C.resolveName('%SOME_NEW_TOKEN%'), 'SOME_NEW_TOKEN');

console.log('[5] 文件名工具');
ok('jsx 判定', C.isScript('a.jsx') && C.isScript('A.JSX') && !C.isScript('a.js'));
eq('取文件名', C.baseName('D:/AIToolbox/scripts/TeX/hello.jsx'), 'hello.jsx');
eq('去扩展名', C.stripExt('hello.jsx'), 'hello');

console.log('');
if (fail) { console.log(`结果：${pass} 项通过，${fail} 项失败`); process.exit(1); }
console.log(`ALL PASS（${pass} 项）`);
