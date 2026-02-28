const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const https = require('https');
const http  = require('http');
const { spawnSync } = require('child_process');

let mainWindow = null;
let recognizer  = null;
let stream      = null;
let isRecognizing = false;
let screenProtectionEnabled = true;

// ────────────────────────────────────────────────
// 模型定义（来自 https://github.com/k2-fsa/sherpa-onnx/releases）
// ────────────────────────────────────────────────
const ASR_RELEASE_BASE = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models';
const HF_MIRROR_BASE   = 'https://hf-mirror.com';

const MODELS = [
  {
    id: 'zh-int8-2025',
    name: '中文流式 2025',
    tag: '推荐',
    desc: '体积最小，速度最快，适合纯中文演讲',
    size: '~126 MB',
    dirName: 'sherpa-onnx-streaming-zipformer-zh-int8-2025-06-30',
    archiveName: 'sherpa-onnx-streaming-zipformer-zh-int8-2025-06-30.tar.bz2',
    checkFile: 'encoder.int8.onnx',
    encoder: 'encoder.int8.onnx',
    decoder: 'decoder.onnx',
    joiner:  'joiner.int8.onnx',
    hfRepo: 'csukuangfj/sherpa-onnx-streaming-zipformer-zh-int8-2025-06-30',
    hfFiles: ['encoder.int8.onnx', 'decoder.onnx', 'joiner.int8.onnx', 'tokens.txt'],
  },
  {
    id: 'zh-en-bilingual',
    name: '中英双语 2023',
    tag: '双语',
    desc: '支持中英文混合朗读',
    size: '~200 MB',
    dirName: 'sherpa-onnx-streaming-zipformer-bilingual-zh-en-2023-02-20',
    archiveName: 'sherpa-onnx-streaming-zipformer-bilingual-zh-en-2023-02-20.tar.bz2',
    checkFile: 'encoder-epoch-99-avg-1.int8.onnx',
    encoder: 'encoder-epoch-99-avg-1.int8.onnx',
    decoder: 'decoder-epoch-99-avg-1.onnx',
    joiner:  'joiner-epoch-99-avg-1.int8.onnx',
    hfRepo: 'csukuangfj/sherpa-onnx-streaming-zipformer-bilingual-zh-en-2023-02-20',
    hfFiles: ['encoder-epoch-99-avg-1.int8.onnx', 'decoder-epoch-99-avg-1.onnx', 'joiner-epoch-99-avg-1.int8.onnx', 'tokens.txt'],
  },
  {
    id: 'zh-multi-2023',
    name: '多方言中文 2023',
    tag: '高精度',
    desc: '14000小时训练数据，识别精度更高',
    size: '~150 MB',
    dirName: 'sherpa-onnx-streaming-zipformer-multi-zh-hans-2023-12-12',
    archiveName: 'sherpa-onnx-streaming-zipformer-multi-zh-hans-2023-12-12.tar.bz2',
    checkFile: 'encoder-epoch-20-avg-1-chunk-16-left-128.int8.onnx',
    encoder: 'encoder-epoch-20-avg-1-chunk-16-left-128.int8.onnx',
    decoder: 'decoder-epoch-20-avg-1-chunk-16-left-128.onnx',
    joiner:  'joiner-epoch-20-avg-1-chunk-16-left-128.int8.onnx',
    hfRepo: 'k2-fsa/sherpa-onnx-streaming-zipformer-multi-zh-hans-2023-12-12',
    hfFiles: ['encoder-epoch-20-avg-1-chunk-16-left-128.int8.onnx', 'decoder-epoch-20-avg-1-chunk-16-left-128.onnx', 'joiner-epoch-20-avg-1-chunk-16-left-128.int8.onnx', 'tokens.txt'],
  },
];

// ────────────────────────────────────────────────
// 配置持久化
// ────────────────────────────────────────────────
const CONFIG_FILE = path.join(__dirname, 'config.json');

function loadConfig() {
  try {
    if (fs.existsSync(CONFIG_FILE))
      return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  } catch {}
  return { activeModelId: 'zh-int8-2025' };
}

function saveConfig(cfg) {
  try { fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2)); } catch {}
}

let config = loadConfig();

function getActiveModel() {
  return MODELS.find(m => m.id === config.activeModelId) || MODELS[0];
}

// ────────────────────────────────────────────────
// 模型文件路径工具
// ────────────────────────────────────────────────
const MODELS_DIR = app.isPackaged
  ? path.join(process.env.LOCALAPPDATA || os.homedir(), 'meeting-teleprompter', 'models')
  : path.join(__dirname, 'models');

function modelDir(model) {
  return path.join(MODELS_DIR, model.dirName);
}

function isModelDownloaded(model) {
  return fs.existsSync(path.join(modelDir(model), model.checkFile));
}

function pathHasNonAscii(p) { return /[^\x00-\x7F]/.test(p); }

function modelDirForLoad(model) {
  const src = modelDir(model);
  if (!pathHasNonAscii(src)) return src;
  // 路径含中文时，复制到纯英文路径供原生模块加载
  const fb = path.join(
    process.env.LOCALAPPDATA || os.tmpdir(),
    'meeting-teleprompter', 'asc-models', model.dirName
  );
  if (!fs.existsSync(path.join(fb, model.checkFile))) {
    try {
      fs.mkdirSync(fb, { recursive: true });
      fs.cpSync(src, fb, { recursive: true });
    } catch { return src; }
  }
  return fb;
}

// ────────────────────────────────────────────────
// 识别器
// ────────────────────────────────────────────────
function initRecognizer() {
  if (recognizer) return true;
  const model = getActiveModel();
  if (!isModelDownloaded(model)) return false;

  const dir = modelDirForLoad(model);
  try {
    const { OnlineRecognizer } = require('sherpa-onnx-node');
    recognizer = new OnlineRecognizer({
      modelConfig: {
        transducer: {
          encoder: path.join(dir, model.encoder),
          decoder: path.join(dir, model.decoder),
          joiner:  path.join(dir, model.joiner),
        },
        tokens:     path.join(dir, 'tokens.txt'),
        numThreads: 2,
        provider:   'cpu',
        debug:      0,
      },
      enableEndpoint:          1,
      rule1MinTrailingSilence: 2.4,
      rule2MinTrailingSilence: 1.2,
      rule3MinUtteranceLength: 20,
      decodingMethod:  'greedy_search',
      maxActivePaths:  4,
    });
    return true;
  } catch (e) {
    console.error('initRecognizer failed:', e.message);
    return false;
  }
}

// ────────────────────────────────────────────────
// 防截屏
// ────────────────────────────────────────────────
function setScreenProtection(enabled) {
  if (!mainWindow) return false;
  try {
    const koffi = require('koffi');
    const u32 = koffi.load('user32.dll');
    const hwndT = process.arch === 'x64' ? 'uint64_t' : 'uint32_t';
    const fn = u32.func(`bool __stdcall SetWindowDisplayAffinity(${hwndT} hwnd, uint32_t dwAffinity)`);
    const buf = mainWindow.getNativeWindowHandle();
    const hwnd = process.arch === 'x64' ? buf.readBigUInt64LE(0) : buf.readUInt32LE(0);
    const ok = fn(hwnd, enabled ? 0x11 : 0x00);
    if (ok) { screenProtectionEnabled = enabled; return true; }
  } catch {}
  mainWindow.setContentProtection(enabled);
  screenProtectionEnabled = enabled;
  return true;
}

// ────────────────────────────────────────────────
// 下载
// ────────────────────────────────────────────────
let dlActive = { req: null, cancelled: false };

function downloadFile(url, destPath, onProgress) {
  return new Promise((resolve, reject) => {
    const file = fs.createWriteStream(destPath);
    let settled = false;
    function done(err) {
      if (settled) return; settled = true;
      if (err) { file.destroy(); try { fs.unlinkSync(destPath); } catch {} reject(err); }
      else resolve();
    }

    function get(u, hops) {
      if (dlActive.cancelled) return done(new Error('已取消'));
      if (hops > 10) return done(new Error('重定向过多'));
      const mod = u.startsWith('https') ? https : http;
      const req = mod.get(u, { timeout: 120000 }, res => {
        if (dlActive.cancelled) { res.destroy(); return done(new Error('已取消')); }
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          const next = new URL(res.headers.location, u).href;
          res.resume(); return get(next, hops + 1);
        }
        if (res.statusCode !== 200) return done(new Error(`HTTP ${res.statusCode}`));
        const total = parseInt(res.headers['content-length'] || '0', 10);
        let dl = 0;
        res.on('data', chunk => {
          if (dlActive.cancelled) { res.destroy(); return; }
          dl += chunk.length;
          file.write(chunk);
          if (onProgress) onProgress(dl, total);
        });
        res.on('end', () => file.end());
        res.on('error', done);
      });
      req.on('error', done);
      req.on('timeout', () => req.destroy(new Error('下载超时')));
      dlActive.req = req;
    }
    file.on('finish', () => done(null));
    file.on('error', done);
    get(url, 0);
  });
}

// 从 hf-mirror.com 逐文件下载
async function downloadFromMirror(model, send) {
  const dest = modelDir(model);
  fs.mkdirSync(dest, { recursive: true });

  const files = model.hfFiles;
  const totalFiles = files.length;

  for (let i = 0; i < totalFiles; i++) {
    if (dlActive.cancelled) throw new Error('已取消');
    const fname = files[i];
    const url = `${HF_MIRROR_BASE}/${model.hfRepo}/resolve/main/${fname}?download=true`;
    const fileDest = path.join(dest, fname);

    send({
      status: 'downloading', percent: Math.floor(i / totalFiles * 100),
      message: `[镜像源] ${fname} (${i + 1}/${totalFiles})`,
    });

    let lastPct = -1;
    await downloadFile(url, fileDest, (dl, total) => {
      if (total > 0) {
        const filePct = Math.floor(dl / total * 100);
        const overallPct = Math.floor((i / totalFiles + (dl / total) / totalFiles) * 100);
        if (filePct !== lastPct) {
          lastPct = filePct;
          send({
            status: 'downloading', percent: overallPct,
            message: `[镜像源] ${fname} ${filePct}% (${i + 1}/${totalFiles})`,
          });
        }
      }
    });
  }
}

// 从 GitHub Releases 下载 tar.bz2
async function downloadFromGitHub(model, send) {
  const tmpFile = path.join(os.tmpdir(), model.archiveName);
  const url = `${ASR_RELEASE_BASE}/${model.archiveName}`;

  send({ status: 'downloading', percent: 0, message: '[GitHub] 连接中…' });

  let lastPct = -1;
  await downloadFile(url, tmpFile, (dl, total) => {
    if (total > 0) {
      const pct = Math.floor(dl / total * 100);
      if (pct !== lastPct) {
        lastPct = pct;
        send({ status: 'downloading', percent: pct, message: `[GitHub] ${pct}%` });
      }
    }
  });

  send({ status: 'extracting', percent: 100, message: '解压中…' });
  fs.mkdirSync(MODELS_DIR, { recursive: true });
  const r = spawnSync('tar', ['-xjf', tmpFile, '-C', MODELS_DIR], { stdio: 'pipe' });
  try { fs.unlinkSync(tmpFile); } catch {}
  if (r.status !== 0) throw new Error('解压失败');
}

async function downloadModel(modelId) {
  const model = MODELS.find(m => m.id === modelId);
  if (!model) return { success: false, error: '未知模型' };

  const send = (data) => mainWindow?.webContents.send('download-progress', { modelId, ...data });

  if (isModelDownloaded(model)) {
    send({ status: 'done', percent: 100 });
    return { success: true };
  }

  dlActive.cancelled = false;

  try {
    fs.mkdirSync(MODELS_DIR, { recursive: true });

    // 优先使用国内镜像源 (hf-mirror.com)
    try {
      send({ status: 'downloading', percent: 0, message: '正在连接国内镜像源…' });
      await downloadFromMirror(model, send);
    } catch (mirrorErr) {
      if (dlActive.cancelled) throw mirrorErr;
      // 镜像失败，清理已下载的部分文件
      const dest = modelDir(model);
      try { fs.rmSync(dest, { recursive: true, force: true }); } catch {}

      console.log('镜像源下载失败，回退到 GitHub:', mirrorErr.message);
      send({ status: 'downloading', percent: 0, message: '镜像源不可用，切换到 GitHub…' });
      await downloadFromGitHub(model, send);
    }

    send({ status: 'done', percent: 100 });
    return { success: true };
  } catch (e) {
    send({ status: 'error', message: e.message });
    return { success: false, error: e.message };
  }
}

// ────────────────────────────────────────────────
// 窗口
// ────────────────────────────────────────────────
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 900, height: 500,
    frame: false, transparent: true,
    alwaysOnTop: true, skipTaskbar: false,
    hasShadow: false, resizable: true, minimizable: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false,
    },
  });
  mainWindow.loadFile(path.join(__dirname, 'src', 'index.html'));
  mainWindow.webContents.on('before-input-event', (_e, input) => {
    if (input.control && input.shift && input.key === 'I')
      mainWindow.webContents.toggleDevTools();
  });
  mainWindow.on('closed', () => {
    mainWindow = null; stream = null; recognizer = null; screenProtectionEnabled = false;
  });

  // 默认开启防截屏
  setScreenProtection(true);
}

// ────────────────────────────────────────────────
// IPC
// ────────────────────────────────────────────────
ipcMain.handle('get-models', () =>
  MODELS.map(m => ({
    id:          m.id,
    name:        m.name,
    tag:         m.tag,
    desc:        m.desc,
    size:        m.size,
    isDownloaded: isModelDownloaded(m),
    isActive:    m.id === config.activeModelId,
  }))
);

ipcMain.handle('set-active-model', (_e, modelId) => {
  if (!MODELS.find(m => m.id === modelId)) return { success: false };
  config.activeModelId = modelId;
  saveConfig(config);
  recognizer = null; // 重置，下次识别时重新加载
  if (stream) { try { stream.inputFinished(); } catch {} stream = null; }
  isRecognizing = false;
  return { success: true };
});

ipcMain.handle('start-download', (_e, modelId) => downloadModel(modelId));

ipcMain.handle('cancel-download', () => {
  dlActive.cancelled = true;
  try { dlActive.req?.destroy(); } catch {}
  return { success: true };
});

ipcMain.handle('check-model', () => isModelDownloaded(getActiveModel()));

ipcMain.handle('start-recognition', () => {
  if (!isModelDownloaded(getActiveModel()))
    return { success: false, error: '模型未下载，请在设置中下载' };
  if (!initRecognizer())
    return { success: false, error: '模型加载失败' };
  stream = recognizer.createStream();
  isRecognizing = true;
  return { success: true };
});

ipcMain.handle('stop-recognition', () => {
  isRecognizing = false;
  if (stream) { try { stream.inputFinished(); } catch {} stream = null; }
  return { success: true };
});

ipcMain.handle('feed-audio', (_e, samples) => {
  if (!isRecognizing || !stream || !recognizer) return null;
  try {
    const f32 = new Float32Array(samples);
    stream.acceptWaveform({ samples: f32, sampleRate: 16000 });
    while (recognizer.isReady(stream)) recognizer.decode(stream);
    const result = recognizer.getResult(stream);
    const isEndpoint = recognizer.isEndpoint(stream);
    if (isEndpoint) recognizer.reset(stream);
    return { text: result.text || '', isEndpoint, isFinal: result.is_final || false };
  } catch { return null; }
});

ipcMain.handle('open-external', (_e, url) => {
  if (typeof url === 'string' && url.startsWith('https://')) {
    require('electron').shell.openExternal(url);
  }
});
ipcMain.handle('get-screen-protection', () => screenProtectionEnabled);
ipcMain.handle('set-screen-protection', (_e, v) => setScreenProtection(v));
ipcMain.handle('set-always-on-top', (_e, v) => { if (mainWindow) mainWindow.setAlwaysOnTop(v); });
ipcMain.handle('set-opacity', (_e, v) => { if (mainWindow) mainWindow.setOpacity(v); });
ipcMain.handle('window-action', (_e, a) => {
  if (!mainWindow) return;
  if (a === 'minimize') mainWindow.minimize();
  if (a === 'close')    mainWindow.close();
});
ipcMain.handle('get-model-dir', () => modelDir(getActiveModel()));
ipcMain.handle('open-models-dir', () => {
  fs.mkdirSync(MODELS_DIR, { recursive: true });
  require('electron').shell.openPath(MODELS_DIR);
});

ipcMain.handle('import-local-model', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: '选择模型压缩包',
    filters: [
      { name: '压缩包', extensions: ['tar.bz2', 'tar.gz', 'zip', 'tar'] },
      { name: '所有文件', extensions: ['*'] }
    ],
    properties: ['openFile']
  });

  if (result.canceled || result.filePaths.length === 0) {
    return { success: false, cancelled: true };
  }

  const filePath = result.filePaths[0];
  try {
    fs.mkdirSync(MODELS_DIR, { recursive: true });
    
    // send extracting status
    mainWindow?.webContents.send('import-status', '正在解压...');
    
    const r = spawnSync('tar', ['-xf', filePath, '-C', MODELS_DIR], { stdio: 'pipe' });
    if (r.status !== 0) {
      throw new Error(r.stderr ? r.stderr.toString() : '解压失败');
    }
    
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// ────────────────────────────────────────────────
// 启动
// ────────────────────────────────────────────────
app.whenReady().then(() => {
  const { session } = require('electron');
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(perm === 'media'));
  createWindow();
});
app.on('window-all-closed', () => app.quit());
