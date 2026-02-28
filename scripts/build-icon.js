/**
 * 将 build/icon.svg 转为 build/icon.ico（多尺寸），供 electron-builder 使用
 */
const path = require('path');
const sharp = require('sharp');
const ico = require('sharp-ico');

const root = path.join(__dirname, '..');
const svgPath = path.join(root, 'build', 'icon.svg');
const icoPath = path.join(root, 'build', 'icon.ico');

ico
  .sharpsToIco(
    [sharp(svgPath)],
    icoPath,
    { sizes: [256, 128, 64, 48, 32, 24, 16] }
  )
  .then((info) => {
    console.log('[build-icon] 已生成', icoPath, info);
  })
  .catch((err) => {
    console.error('[build-icon] 失败:', err);
    process.exit(1);
  });
