const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const runtime = path.resolve(__dirname, '../../orb-farmer');
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

if (fs.existsSync(path.join(runtime, 'resources/app.asar'))) {
  const child = spawn(path.join(runtime, 'Orb Farmer.exe'), [], { cwd: runtime, stdio: 'inherit', env });
  child.on('error', error => { console.error(error.message); process.exitCode = 1; });
  child.on('exit', code => { process.exitCode = code ?? 1; });
} else {
  let electronBin;
  try {
    electronBin = require('electron');
  } catch {
    console.error('Electron runtime missing. Run "npm install" or build orb-farmer first.');
    process.exitCode = 1;
  }
  if (electronBin) {
    const child = spawn(electronBin, ['.'], { cwd: root, stdio: 'inherit', env });
    child.on('error', error => { console.error(error.message); process.exitCode = 1; });
    child.on('exit', code => { process.exitCode = code ?? 1; });
  }
}
