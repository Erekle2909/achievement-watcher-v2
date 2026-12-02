'use strict';

const { execFile } = require('node:child_process');
const { existsSync } = require('node:fs');
const { createHash } = require('node:crypto');
const path = require('node:path');

const native = path.join(__dirname, 'WindowsToast.exe');
const script = path.join(__dirname, 'windows-toast.ps1');

function xml(value) {
  return String(value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>"']/g,
    char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char]);
}

function makeRequest(option) {
  const timestamp = new Date(Number(option.timeStamp) * 1000);
  const displayTime = option.timeStamp && Number.isFinite(timestamp.getTime()) ? ' displayTimestamp="' + timestamp.toISOString() + '"' : '';
  const activation = option.onClick ? ' activationType="protocol" launch="' + xml(option.onClick) + '"' : '';
  const elements = ['<toast' + activation + displayTime + '>'];
  if (option.group) {
    elements.push('<header id="' + xml(option.group.id) + '" title="' + xml(option.group.title) + '" arguments=""/>');
  }
  elements.push('<visual><binding template="ToastGeneric"><text>' + xml(option.title) + '</text><text>' + xml(option.message) + '</text>');
  if (option.icon) elements.push('<image placement="appLogoOverride" src="' + xml(option.icon) + '"' + (option.cropIcon ? ' hint-crop="circle"' : '') + '/>');
  if (option.headerImg) elements.push('<image placement="hero" src="' + xml(option.headerImg) + '"/>');
  if (option.footerImg) elements.push('<image src="' + xml(option.footerImg) + '"/>');
  if (option.attribution) elements.push('<text placement="attribution">' + xml(option.attribution) + '</text>');
  if (option.progress) {
    const fraction = Number(option.progress.percent) / 100;
    elements.push('<progress value="' + (Number.isFinite(fraction) ? Math.max(0, Math.min(1, fraction)) : 'indeterminate') +
      '" status="' + xml(option.progress.footer) + '"/>');
  }
  elements.push('</binding></visual><audio silent="' + Boolean(option.silent) + '"' +
    (option.audio ? ' src="' + xml(option.audio) + '"' : '') + '/></toast>');
  // Windows versions before build 15063 limit a toast tag to 16 characters.
  const tag = option.uniqueID ? createHash('sha256').update(String(option.uniqueID)).digest('hex').slice(0, 16) : '';
  return { appID: option.appID || 'Microsoft.WindowsStore_8wekyb3d8bbwe!App', xml: elements.join(''), tag };
}

function toast(option, { validate = false } = {}) {
  const request = makeRequest(option);
  const useNative = !option.disableWinRT && existsSync(native);
  const exe = useNative ? native : path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const args = useNative ? [] : ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script];
  if (validate) args.push(useNative ? '--validate' : '-Validate');
  return new Promise((resolve, reject) => {
    const proc = execFile(exe, args, { windowsHide: true, timeout: 15000 }, (error, stdout, stderr) => {
      if (error) reject(new Error((stderr || error.message).trim()));
      else resolve();
    });
    proc.stdin.on('error', reject);
    proc.stdin.end(JSON.stringify(request));
  });
}

toast.isWinRTAvailable = () => existsSync(native);
module.exports = toast;
