'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const SCOPE = Object.freeze({ platform: 'linux', arch: 'x64', packageType: 'deb' });
function scopeFor(packageType = 'deb') {
  if (!['deb','rpm','pacman'].includes(packageType)) throw Error('Unsupported Linux package type');
  return packageType === 'deb' ? SCOPE : Object.freeze({ ...SCOPE, packageType });
}
function installedPackageType() { return require('../../package.json').linuxPackageType || 'deb'; }
function packageExtension(packageType) { scopeFor(packageType); return packageType === 'pacman' ? 'pkg.tar.zst' : packageType; }
const VERSION = /^\d+\.\d+\.\d+$/;
const HASH = /^[A-Za-z0-9+/]{86}==$/;
function compare(a, b) { const x=a.split('.').map(Number),y=b.split('.').map(Number); return x[0]-y[0]||x[1]-y[1]||x[2]-y[2]; }
function allows(manifest, info, scope = SCOPE) {
  if (!['deb','rpm','pacman'].includes(scope.packageType) || scope.platform !== 'linux' || scope.arch !== 'x64') return false;
  if (!manifest || manifest.kind !== 'update-manifest' || Object.keys(scope).some(k => manifest[k] !== scope[k])) return false;
  if (!VERSION.test(manifest.version || '') || !HASH.test(manifest.sha512 || '')) return false;
  const extension = packageExtension(scope.packageType);
  if (!new RegExp('^[A-Za-z0-9][A-Za-z0-9._-]{1,160}\\.' + extension.replaceAll('.', '\\.') + '$').test(manifest.artifactName || '')) return false;
  try { const u=new URL(manifest.feedUrl); if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash)return false; } catch { return false; }
  if (manifest.blockedBelow && (!VERSION.test(manifest.blockedBelow) || compare(manifest.version, manifest.blockedBelow) <= 0)) return false;
  if (!info) return true;

  const files=info.files?.filter(f=>typeof f.url==='string'&&f.url.endsWith('.'+extension)) || [];
  return info.version===manifest.version && files.length===1 && files[0].url===manifest.artifactName && files[0].sha512===manifest.sha512;
}
function verifyFile(file, manifest, scope = SCOPE) {
  if (!allows(manifest, undefined, scope) || !path.isAbsolute(file || '') || !fs.lstatSync(file).isFile()) throw Error('The Linux update file could not be verified.');
  const bytes=fs.readFileSync(file);
  const magic = scope.packageType === 'pacman' ? Buffer.from([0x28,0xb5,0x2f,0xfd]) : scope.packageType === 'rpm' ? Buffer.from([0xed,0xab,0xee,0xdb]) : Buffer.from('!<arch>\n');
  if (bytes.length < 8 || !bytes.subarray(0,magic.length).equals(magic) || crypto.createHash('sha512').update(bytes).digest('base64') !== manifest.sha512) throw Error('The Linux update file has changed. Please download it again.');
}

function makeNative({ DebUpdater, RpmUpdater, PacmanUpdater, scope = SCOPE, install = spawnSync, verify = (file, manifest) => verifyFile(file, manifest, scope) }) {
  scopeFor(scope.packageType);
  const Native = scope.packageType === 'pacman' ? PacmanUpdater : scope.packageType === 'rpm' ? RpmUpdater : DebUpdater;
  return new class extends Native {
    doDownloadUpdate(options) {
      if (scope.packageType !== 'pacman') return super.doDownloadUpdate(options);

      const manifest = this.authorizedDownloadManifest;
      if (!allows(manifest, options.updateInfoAndProvider.info, scope)) throw Error('The Arch update metadata could not be verified.');
      const files = options.updateInfoAndProvider.provider.resolveFiles(options.updateInfoAndProvider.info)
        .filter(f => f.info.url === manifest.artifactName && f.info.sha512 === manifest.sha512);
      if (files.length !== 1) throw Error('The Arch update package is ambiguous.');
      const fileInfo = files[0];
      return this.executeDownload({fileExtension:'pkg.tar.zst',fileInfo,downloadUpdateOptions:options,
        task:async(file,downloadOptions)=>{
          if (this.listenerCount('download-progress') > 0) downloadOptions.onProgress = progress => this.emit('download-progress',progress);
          await this.httpExecutor.download(fileInfo.url,file,downloadOptions);
        }});
    }
    doInstall(options) {
      try {
        const file=this.downloadedUpdateHelper?.file;
        verify(file, this.authorizedManifest);

        const command = scope.packageType === 'pacman'
          ? ['/usr/bin/pacman','--upgrade','--noconfirm',file]
          : scope.packageType === 'rpm'
          ? ['/usr/bin/dnf','--assumeyes','install',file]
          : ['/usr/bin/dpkg','--install',file];
        const result=install('/usr/bin/pkexec', command, {
          shell:false, encoding:'utf8', timeout:180000, maxBuffer:128*1024,
          env:{...process.env,PATH:'/usr/sbin:/usr/bin:/sbin:/bin'},
        });
        if(result.error||result.status!==0)throw Error('Bản cập nhật Linux chưa được cài đặt. Hãy chấp thuận hộp thoại xác thực hệ thống hoặc tự cài gói đã tải xuống. Các tài khoản đã lưu vẫn được giữ nguyên.');
        if(options.isForceRunAfter)this.app.relaunch();
        return true;
      } catch(error) { this.dispatchError(new Error(error.message)); return false; }
    }
  }({provider:'generic',url:'https://updates.orbfarmer.app/linux/x64/'+scope.packageType});
}
function create({ app, serviceClient, onChange = () => {}, beforeInstall, native, arch = process.arch, packageType = installedPackageType(), interval = setInterval, clear = clearInterval }) {
  const scope = scopeFor(packageType);
  let state={status:'idle',version:null,error:null,requiresInstallAction:true},timer,pending,authorization,installing=false;
  const emit=patch=>{state={...state,...patch};onChange(state);};
  const getNative=()=>native ||= makeNative({ ...require('electron-updater'), scope });
  const check=()=>{
    if(!app.isPackaged||arch!=='x64'||installing||state.status==='ready')return Promise.resolve();
    if(pending)return pending;
    pending=(async()=>{
      try {
        const signed=await serviceClient.fetchUpdateManifest(scope);

        if(!allows(signed, undefined, scope))return emit({status:'idle',error:null});
        if(compare(signed.version,app.getVersion())<=0)return emit({status:'idle',error:null});
        const n=getNative();n.setFeedURL({provider:'generic',url:signed.feedUrl});
        emit({status:'checking',error:null});
        const result=await n.checkForUpdates();
        if(!result?.updateInfo||!allows(signed,result.updateInfo,scope))return emit({status:'idle',error:'Không thể xác minh dữ liệu bản cập nhật Linux.'});
        authorization=signed;
        if (scope.packageType === 'pacman') n.authorizedDownloadManifest=signed;
        emit({status:'downloading',version:signed.version,error:null});
        await n.downloadUpdate();
      } catch { emit({status:'idle',error:'Không thể kiểm tra hoặc tải bản cập nhật Linux. Ứng dụng sẽ kiểm tra lại sau.'}); }
    })().finally(()=>{pending=null;});
    return pending;
  };
  function start() {
    if(!app.isPackaged||arch!=='x64'){emit({status:'dev'});return;}
    const n=getNative();n.autoDownload=false;n.autoInstallOnAppQuit=false;n.logger=null;
    n.on('update-downloaded',info=>{if(allows(authorization,info,scope))emit({status:'ready',version:info.version,error:null});});
    n.on('error',()=>emit({status:state.status==='ready'||installing?'ready':'idle',error:'Không thể cài đặt bản cập nhật Linux. Các tài khoản đã lưu vẫn được giữ nguyên.'}));
    check();timer=interval(check,5*60*1000);timer.unref?.();
  }
  async function restartAndInstall() {
    if(state.status!=='ready'||installing)return{ok:false,error:'Chưa có bản cập nhật Linux nào sẵn sàng.'};
    installing=true;
    try {
      const fresh=await serviceClient.fetchUpdateManifest(scope);
      if(!allows(fresh,undefined,scope)||fresh.version!==authorization.version||fresh.sha512!==authorization.sha512||fresh.artifactName!==authorization.artifactName)throw Error('Bản cập nhật Linux này không còn được ủy quyền. Vui lòng kiểm tra lại sau.');

      verifyFile(getNative().downloadedUpdateHelper?.file,fresh,scope);
      if(typeof beforeInstall!=='function')throw Error('Hãy đóng các tài khoản Discord đang chạy trước khi cài bản cập nhật.');
      await beforeInstall();
      getNative().authorizedManifest=fresh;
      getNative().quitAndInstall(true,true);
      return{ok:true};
    } catch(error) { emit({status:'ready',error:error.message});return{ok:false,error:error.message}; }
    finally {installing=false;}
  }
  return{start,check,restartAndInstall,getState:()=>state,stop:()=>{if(timer)clear(timer);timer=null;}};
}
module.exports={create,allows,verifyFile,makeNative,SCOPE,scopeFor,installedPackageType,packageExtension};
