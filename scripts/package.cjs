const fs = require('node:fs');
const path = require('node:path');
const asar = require('@electron/asar');
const { headerHash, updateExecutableIntegrity } = require('./executable-integrity.cjs');
const root = path.resolve(__dirname, '..');
const resources = path.resolve(root, '../orb-farmer/resources');
const destination = path.join(resources, 'app.asar');
const executable = path.join(resources, '../Orb Farmer.exe');

async function build() {
  if (!fs.existsSync(executable) || !fs.existsSync(destination)) {
    throw new Error('The bundled Windows runtime is missing: orb-farmer/Orb Farmer.exe');
  }
  for (const name of Object.keys(require('../package.json').dependencies)) {
    require.resolve(name, { paths: [root] });
  }
  fs.mkdirSync(resources, { recursive: true });
  const temporary = path.join(resources, `app-${process.pid}-${Date.now()}.asar.tmp`);
  const exeTemporary = executable + '.tmp';
  const stamp = Date.now();
  const archiveBackup = destination + '.' + stamp + '.bak';
  const executableBackup = executable + '.' + stamp + '.bak';
  try {
    const files = [path.join(root, 'package.json')];
    function include(directory) {
      files.push(directory);
      for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const file = path.join(directory, entry.name);
        if (entry.isDirectory()) include(file);
        else if (entry.isFile()) files.push(file);
        else throw new Error('Unsupported package entry: ' + file);
      }
    }
    include(path.join(root, 'src'));
    include(path.join(root, 'node_modules'));
    await asar.createPackageFromFiles(root, temporary, files);
    const manifest = JSON.parse(asar.extractFile(temporary, 'package.json').toString());
    asar.statFile(temporary, path.normalize(manifest.main));
    asar.statFile(temporary, path.normalize('src/preload.js'));
    asar.statFile(temporary, path.normalize('src/renderer/index.html'));
    const updatedExecutable = updateExecutableIntegrity(fs.readFileSync(executable), headerHash(asar, destination), headerHash(asar, temporary));
    fs.writeFileSync(exeTemporary, updatedExecutable, { flag: 'wx' });
    fs.copyFileSync(destination, archiveBackup, fs.constants.COPYFILE_EXCL);
    fs.copyFileSync(executable, executableBackup, fs.constants.COPYFILE_EXCL);
    fs.renameSync(exeTemporary, executable);
    try { fs.renameSync(temporary, destination); }
    catch (error) { fs.copyFileSync(executableBackup, executable); throw error; }
    console.log('Built ' + destination);
    console.log('Updated executable integrity metadata; integrity checking remains enabled.');
  } finally {
    try { fs.unlinkSync(temporary); } catch { /* installed or not created */ }
    try { fs.unlinkSync(exeTemporary); } catch { /* installed or not created */ }
  }
}
build().catch(error => { console.error(error.message); process.exitCode = 1; });
