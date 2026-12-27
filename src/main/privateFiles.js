const path = require('node:path');

async function removeStagingDirectory(disk, directory, parent, prefix) {
  const base = path.resolve(parent), target = path.resolve(directory);
  if (path.dirname(target) !== base || !['.provision-', '.http-compat-'].includes(prefix) ||
      !path.basename(target).startsWith(prefix)) throw new Error('Invalid private-client staging path');
  try {
    const stat = disk.lstatSync(target);
    if (stat.isSymbolicLink() || !stat.isDirectory() ||
        path.dirname(disk.realpathSync(target)).toLowerCase() !== disk.realpathSync(base).toLowerCase()) {
      throw new Error('Invalid private-client staging path');
    }
  } catch (error) {
    if (error.code === 'ENOENT') return true;
    if (error.code) return false;
    throw error;
  }
  try {
    await disk.promises.rm(target, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    return true;
  } catch { return false; }
}

module.exports = { removeStagingDirectory };
