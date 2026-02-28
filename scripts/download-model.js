/**
 * 下载 sherpa-onnx 中文流式语音识别模型（2025 版，体积更小）
 * 运行: npm run download-model
 *
 * 模型: sherpa-onnx-streaming-zipformer-zh-int8-2025-06-30
 * 来源: https://github.com/k2-fsa/sherpa-onnx/releases (asr-models)
 * 需要: Windows 10 1803+ (内置 tar 解压 .tar.bz2)
 */

const { spawnSync } = require('child_process');
const https = require('https');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const MODEL_NAME = 'sherpa-onnx-streaming-zipformer-zh-int8-2025-06-30';
const ARCHIVE_NAME = MODEL_NAME + '.tar.bz2';
const DOWNLOAD_URL = `https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/${ARCHIVE_NAME}`;
const MODELS_DIR = path.join(__dirname, '..', 'models');
const MODEL_DIR = path.join(MODELS_DIR, MODEL_NAME);
const TMP_FILE = path.join(os.tmpdir(), ARCHIVE_NAME);

const CHECK_FILES = ['tokens.txt', 'encoder.int8.onnx'];

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function formatSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / 1024 / 1024).toFixed(1) + ' MB';
}

function alreadyDownloaded() {
  return CHECK_FILES.every(f => {
    const p = path.join(MODEL_DIR, f);
    return fs.existsSync(p) && fs.statSync(p).size > 1000;
  });
}

/** 用 Node.js https 下载（跟随重定向），显示进度 */
function downloadFile(url, dest) {
  return new Promise((resolve, reject) => {
    console.log(`\n  下载中: ${path.basename(dest)}`);
    console.log(`  URL   : ${url}`);

    const file = fs.createWriteStream(dest);
    let downloaded = 0;
    let total = 0;
    let lastPct = -1;

    function doGet(reqUrl, hops) {
      if (hops > 10) return reject(new Error('重定向次数过多'));
      const mod = reqUrl.startsWith('https') ? https : http;
      mod.get(reqUrl, { timeout: 600000 }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          doGet(res.headers.location, hops + 1);
          return;
        }
        if (res.statusCode !== 200) {
          file.destroy();
          return reject(new Error(`HTTP ${res.statusCode} — ${reqUrl}`));
        }
        total = parseInt(res.headers['content-length'] || '0', 10);
        res.pipe(file);
        res.on('data', chunk => {
          downloaded += chunk.length;
          if (total > 0) {
            const pct = Math.floor(downloaded / total * 100);
            if (pct !== lastPct && pct % 5 === 0) {
              lastPct = pct;
              process.stdout.write(
                `\r  进度  : ${pct}%  (${formatSize(downloaded)} / ${formatSize(total)})    `
              );
            }
          }
        });
        file.on('finish', () => {
          file.close();
          console.log(`\r  完成  : ${formatSize(downloaded)}                              `);
          resolve();
        });
      }).on('error', reject).on('timeout', function () {
        this.destroy(new Error('下载超时（10 分钟无数据）'));
      });
    }
    doGet(url, 0);
    file.on('error', reject);
  });
}

/** 解压 .tar.bz2 到目标目录，使用系统 tar */
function extract(archive, destDir) {
  console.log(`\n  解压中: ${path.basename(archive)} → ${destDir}`);
  ensureDir(destDir);
  // Windows 10 1803+ 内置 tar (libarchive) 支持 .bz2
  const result = spawnSync(
    'tar',
    ['-xjf', archive, '-C', destDir],
    { stdio: 'inherit', encoding: 'utf8' }
  );
  if (result.status !== 0) {
    throw new Error(`tar 解压失败 (exit ${result.status})。请确保 Windows 版本 >= 1803，或手动解压。`);
  }
  console.log('  解压完成 ✅');
}

async function main() {
  console.log('\n======================================');
  console.log('  sherpa-onnx 中文语音识别模型下载');
  console.log('======================================\n');
  console.log('模型:', MODEL_NAME);
  console.log('目标:', MODEL_DIR);

  // 已存在则跳过
  if (alreadyDownloaded()) {
    console.log('\n✅ 模型已存在，无需重新下载！直接运行: npm start\n');
    return;
  }

  ensureDir(MODELS_DIR);

  // 如果临时文件已存在且大小 > 50MB，说明上次下载了一半
  let skipDownload = false;
  if (fs.existsSync(TMP_FILE) && fs.statSync(TMP_FILE).size > 50 * 1024 * 1024) {
    console.log(`\n  发现已部分下载的压缩包 (${formatSize(fs.statSync(TMP_FILE).size)})，尝试直接解压...`);
    skipDownload = true;
  }

  if (!skipDownload) {
    try {
      await downloadFile(DOWNLOAD_URL, TMP_FILE);
    } catch (err) {
      // 清理不完整的临时文件
      if (fs.existsSync(TMP_FILE)) fs.unlinkSync(TMP_FILE);
      console.error('\n  ❌ 下载失败:', err.message);
      console.error('\n  💡 如果因网络原因失败，可手动下载以下文件并放到 models 目录:');
      console.error(`     ${DOWNLOAD_URL}`);
      console.error(`     然后运行: tar -xjf ${ARCHIVE_NAME} -C models/`);
      process.exit(1);
    }
  }

  try {
    extract(TMP_FILE, MODELS_DIR);
  } catch (err) {
    console.error('\n  ❌ 解压失败:', err.message);
    process.exit(1);
  }

  // 删除临时压缩包
  try { fs.unlinkSync(TMP_FILE); } catch {}

  // 验证
  if (alreadyDownloaded()) {
    console.log('\n✅ 模型下载并解压完成！运行: npm start\n');
  } else {
    console.error('\n  ❌ 文件验证失败，解压后文件不完整，请重试。');
    process.exit(1);
  }
}

main().catch(err => {
  console.error('\n未预期错误:', err);
  process.exit(1);
});
