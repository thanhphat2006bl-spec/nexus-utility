'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

function quote(value) {
  if (/[\r\n\0]/.test(value)) throw new Error('Invalid startup path');
  return '"' + value.replace(/%/g, '%%').replace(/["`$\\]/g, '\\$&') + '"';
}
function setAutostart(enabled, { executable = process.execPath, args = [], configHome = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config') } = {}) {
  if (!path.isAbsolute(configHome) || !path.isAbsolute(executable) || !Array.isArray(args)) throw new Error('Invalid startup configuration');
  const directory = path.join(configHome, 'autostart'), file = path.join(directory, 'nexus-utility.desktop');
  if (!enabled) { fs.rmSync(file, { force: true }); return; }
  const text = '[Desktop Entry]\nType=Application\nName=Nexus Utility\nExec=' + [executable, ...args].map(quote).join(' ') + '\nTerminal=false\nX-GNOME-Autostart-enabled=true\n';
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(file + '.tmp', text, { mode: 0o600 });
  fs.renameSync(file + '.tmp', file);
}
module.exports = { quote, setAutostart };
