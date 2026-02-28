const path = require('path');
const { execFileSync } = require('child_process');
const fs = require('fs');

exports.default = async function (context) {
  if (process.platform !== 'win32') return;

  const exePath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.exe`);
  const icoPath = path.resolve(__dirname, '..', 'build', 'icon.ico');

  if (!fs.existsSync(exePath) || !fs.existsSync(icoPath)) return;

  // Find rcedit in electron-builder cache or node_modules
  const cacheBase = path.join(process.env.LOCALAPPDATA || '', 'electron-builder', 'Cache', 'winCodeSign');
  let rcedit = null;

  if (fs.existsSync(cacheBase)) {
    for (const sub of fs.readdirSync(cacheBase)) {
      const candidate = path.join(cacheBase, sub, 'rcedit-x64.exe');
      if (fs.existsSync(candidate)) { rcedit = candidate; break; }
    }
  }

  if (!rcedit) {
    try {
      rcedit = require.resolve('@electron/rcedit');
    } catch {}
  }

  if (!rcedit) {
    console.warn('[after-pack] rcedit not found, skipping icon embed');
    return;
  }

  try {
    execFileSync(rcedit, ['--set-icon', icoPath, exePath]);
    console.log('[after-pack] Icon embedded into', path.basename(exePath));
  } catch (err) {
    console.warn('[after-pack] rcedit failed:', err.message);
  }
};
