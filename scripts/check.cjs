const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(file) : /\.(?:js|cjs)$/.test(file) ? [file] : [];
  });
}
let failed = false;
const files = ['src', 'scripts', 'tests'].flatMap(dir => walk(path.join(root, dir)));
for (const file of files) {
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (result.error || result.status !== 0) {
    failed = true;
    console.error(result.error || result.stderr);
  }
  for (const match of fs.readFileSync(file, 'utf8').matchAll(/require\(\s*['"](\.[^'"]+)['"]\s*\)/g)) {
    const target = path.resolve(path.dirname(file), match[1]);
    if (!['', '.js', '.cjs', '.json', '/index.js'].some(suffix => fs.existsSync(target + suffix))) {
      failed = true;
      console.error('Missing local module: ' + path.relative(root, file) + ' -> ' + match[1]);
    }
  }
}
for (const name of Object.keys(require('../package.json').dependencies)) {
  try { require.resolve(name, { paths: [root] }); }
  catch { failed = true; console.error('Missing dependency: ' + name); }
}
console.log(`Checked ${files.length} JavaScript files and runtime dependencies.`);
process.exitCode = failed ? 1 : 0;
