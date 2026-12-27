'use strict';
const path=require('node:path');

function windowsArgs(command){
  if(typeof command!=='string'||command.length>32768||command.includes('\0'))return null;
  const args=[];let i=0;
  while(i<command.length){
    while(/[ \t]/.test(command[i]||'\0'))i++;
    if(i===command.length)break;
    let arg='',quoted=false;
    while(i<command.length&&(quoted||!/[ \t]/.test(command[i]))){
      let slashes=0;while(command[i]==='\\'){slashes++;i++;}
      if(command[i]==='"'){
        arg+='\\'.repeat(Math.floor(slashes/2));
        if(slashes%2){arg+='"';i++;}
        else if(quoted&&command[i+1]==='"'){arg+='"';i+=2;}
        else {quoted=!quoted;i++;}
      }else{arg+='\\'.repeat(slashes);if(i<command.length&&(quoted||!/[ \t]/.test(command[i]))){arg+=command[i];i++;}}
    }
    if(quoted)return null;
    args.push(arg);
  }
  return args;
}
const samePath=(a,b)=>typeof a==='string'&&typeof b==='string'&&path.win32.isAbsolute(a)&&path.win32.isAbsolute(b)&&path.win32.resolve(a).toLowerCase()===path.win32.resolve(b).toLowerCase();
function matchesPrivateProcess(info,{pid,exe,profileDir,port}){
  if(!info||!Number.isSafeInteger(pid)||pid<=0||info.ProcessId!==pid||!samePath(info.ExecutablePath,exe)||!Number.isInteger(port)||port<1024||port>65535)return false;
  const args=windowsArgs(info.CommandLine);if(!args||!args.length||args.some(a=>/^--type(?:=|$)/i.test(a)))return false;
  const profiles=args.filter(a=>/^--user-data-dir(?:=|$)/i.test(a)),ports=args.filter(a=>/^--remote-debugging-port(?:=|$)/i.test(a));
  return profiles.length===1&&ports.length===1&&profiles[0].startsWith('--user-data-dir=')&&samePath(profiles[0].slice('--user-data-dir='.length),profileDir)&&ports[0]==='--remote-debugging-port='+port;
}

function readPrivateProcess(expected, run = require('child_process').execFile) {
  const {pid}=expected;
  if(!Number.isSafeInteger(pid)||pid<=0||pid>0xffffffff)return Promise.resolve({matched:false,reason:'invalid-pid'});
  const script="[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); $ErrorActionPreference='Stop'; $p=Get-CimInstance Win32_Process -Filter 'ProcessId="+pid+"'; if($p){$p | Select-Object ProcessId,ExecutablePath,CommandLine,@{Name='CreationDateTicks';Expression={if($_.CreationDate){$_.CreationDate.ToUniversalTime().Ticks.ToString()}}} | ConvertTo-Json -Compress}";
  return new Promise(resolve=>{
    run('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,timeout:8000,maxBuffer:32768},(error,stdout)=>{
      if(error)return resolve({matched:false,reason:error.killed?'metadata-timeout':'metadata-command-failed'});
      if(!String(stdout||'').trim())return resolve({matched:false,reason:'process-missing'});
      let info;try{info=JSON.parse(String(stdout));}catch{return resolve({matched:false,reason:'metadata-invalid'});}
      if(!info||typeof info.ExecutablePath!=='string')return resolve({matched:false,reason:'executable-unavailable'});
      if(typeof info.CommandLine!=='string')return resolve({matched:false,reason:'arguments-unavailable'});
      if(!matchesPrivateProcess(info,expected))return resolve({matched:false,reason:'identity-mismatch'});
      const creationTime=typeof info.CreationDateTicks==='string'&&/^\d{1,20}$/.test(info.CreationDateTicks)?info.CreationDateTicks:null;
      resolve({matched:true,reason:'verified',creationTime});
    });
  });
}

async function vacantPrivateSlot(exe, port, run = require('child_process').execFile) {
  if (!path.win32.isAbsolute(exe) || !/^Discord(?:PTB|Canary)?\.exe$/i.test(path.win32.basename(exe)) ||
      !Number.isInteger(port) || port < 1024 || port > 65535) return false;
  const script = "$ErrorActionPreference='Stop';" +
    "$listeners=[Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners();" +
    "if (@($listeners | Where-Object {$_.Port -eq [int]$env:ORB_RECOVERY_PORT}).Count) { 'busy'; exit };" +
    "$name=[IO.Path]::GetFileName($env:ORB_RECOVERY_EXE);" +
    "$rows=Get-CimInstance Win32_Process -Filter (\"Name='\"+$name+\"'\");" +
    "foreach($p in $rows){if(!$p.ExecutablePath -or $p.ExecutablePath -eq $env:ORB_RECOVERY_EXE){'busy';exit}};'vacant'";
  return new Promise(resolve => run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
    { windowsHide: true, timeout: 8000, maxBuffer: 4096, env: { ...process.env, ORB_RECOVERY_PORT: String(port), ORB_RECOVERY_EXE: exe } },
    (error, stdout) => resolve(!error && String(stdout).trim() === 'vacant')));
}
module.exports={windowsArgs,matchesPrivateProcess,readPrivateProcess,vacantPrivateSlot};
