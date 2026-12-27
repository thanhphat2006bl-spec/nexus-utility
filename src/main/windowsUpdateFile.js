'use strict';
const fs = require('node:fs');
const crypto = require('node:crypto');

function verifyWindowsUpdateFile(file, manifest) {
  let regular = false;
  try { regular = typeof file === 'string' && file.toLowerCase().endsWith('.exe') && fs.statSync(file).isFile(); } catch { /* Cache may have been removed. */ }
  if (!regular) {
    throw Error('The downloaded update is missing. Download the latest installer from orbfarmer.app.');
  }
  const hash = crypto.createHash('sha512').update(fs.readFileSync(file)).digest('base64');
  if (hash !== manifest.sha512) throw Error('The downloaded update changed. Download the latest installer from orbfarmer.app.');
}
module.exports = { verifyWindowsUpdateFile };
