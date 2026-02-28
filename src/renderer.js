/* ======================================================
   提词器渲染进程主逻辑
   ====================================================== */

// ---- 状态 ----
let currentView = 'editor';
let isRecognizing = false;
let audioContext = null;
let audioWorkletNode = null;
let micStream = null;
let matcher = null;
let charElements = [];
let scriptText = '';
let fontSize = 36;
let modelAvailable = false;
let audioProcessing = false;
let isFocusMode = false;
let isSettingsOpen = false;

// ---- 识别灵敏度预设 ----
const SENSITIVITY_PRESETS = [
  { label: '最保守', maxLeadChars:  8, minRatio: 0.65, skipTolerance: 4, desc: '需要非常精确的匹配才会推进，适合语速慢、发音标准的场景' },
  { label: '保守',   maxLeadChars: 12, minRatio: 0.55, skipTolerance: 6, desc: '匹配要求较高，不容易误跳，但可能稍微跟不上语速' },
  { label: '中等',   maxLeadChars: 20, minRatio: 0.45, skipTolerance: 8, desc: '平衡灵敏度与准确性，适合大多数场景（默认）' },
  { label: '灵敏',   maxLeadChars: 30, minRatio: 0.35, skipTolerance: 10, desc: '容易触发推进，适合语速较快或识别效果一般的场景' },
  { label: '最灵敏', maxLeadChars: 45, minRatio: 0.25, skipTolerance: 14, desc: '极易触发推进，可能出现误跳，适合测试或快速跑稿' },
];

let sensitivityLevel = parseInt(localStorage.getItem('sensitivity') || '3', 10);

function applySensitivity(level) {
  sensitivityLevel = Math.max(1, Math.min(5, level));
  localStorage.setItem('sensitivity', sensitivityLevel);
  if (matcher) {
    const p = SENSITIVITY_PRESETS[sensitivityLevel - 1];
    matcher.maxLeadChars  = p.maxLeadChars;
    matcher.minRatio      = p.minRatio;
    matcher.skipTolerance = p.skipTolerance;
  }
}

// ---- DOM 引用 ----
const editorView           = document.getElementById('editor-view');
const teleprompterView     = document.getElementById('teleprompter-view');
const scriptInput          = document.getElementById('script-input');
const btnStartTeleprompter = document.getElementById('btn-start-teleprompter');
const btnBack              = document.getElementById('btn-back');
const btnToggleRec         = document.getElementById('btn-toggle-recognition');
const recIcon              = document.getElementById('rec-icon');
const recLabel             = document.getElementById('rec-label');
const btnResetPos          = document.getElementById('btn-reset-pos');
const btnFontInc           = document.getElementById('btn-font-inc');
const btnFontDec           = document.getElementById('btn-font-dec');
const fontSizeDisplay      = document.getElementById('font-size-display');
const opacitySlider        = document.getElementById('opacity-slider');
const textDisplay          = document.getElementById('text-display');
const teleprompterContent  = document.getElementById('teleprompter-content');
const recStatusDot         = document.getElementById('rec-status-dot');
const recStatusText        = document.getElementById('rec-status-text');
const lastRecognized       = document.getElementById('last-recognized');
const alwaysOnTopCb        = document.getElementById('always-on-top');
const screenProtectionCb   = document.getElementById('screen-protection');
const btnMinimize          = document.getElementById('btn-minimize');
const btnClose             = document.getElementById('btn-close');
const btnClear             = document.getElementById('btn-clear');
const btnFocusMode         = document.getElementById('btn-focus-mode');
const focusExitHint        = document.getElementById('focus-exit-hint');
const modelStatusIcon      = document.getElementById('model-status-icon');
const modelStatusText      = document.getElementById('model-status-text');

// 设置面板
const btnSettings          = document.getElementById('btn-settings');
const settingsOverlay      = document.getElementById('settings-overlay');
const settingsPanel        = document.getElementById('settings-panel');
const btnCloseSettings     = document.getElementById('btn-close-settings');
const sensitivitySlider    = document.getElementById('sensitivity-slider');
const sensitivityDesc      = document.getElementById('sensitivity-desc');
const modelList            = document.getElementById('model-list');
const btnImportModel       = document.getElementById('btn-import-model');
const btnOpenModelsDir     = document.getElementById('btn-open-models-dir');
const importStatusText     = document.getElementById('import-status-text');

// 主题切换
const btnTheme             = document.getElementById('btn-theme');

// 帮助面板
const btnHelp              = document.getElementById('btn-help');
const helpOverlay          = document.getElementById('help-overlay');
const helpPanel            = document.getElementById('help-panel');
const btnCloseHelp         = document.getElementById('btn-close-help');
let isHelpOpen             = false;

// ---- 初始化 ----
async function init() {
  matcher = new TextMatcher();
  applySensitivity(sensitivityLevel);

  // 检查模型（带超时）
  try {
    modelAvailable = await Promise.race([
      window.api.checkModel(),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 3000)),
    ]);
    updateModelStatus(modelAvailable);
  } catch {
    updateModelStatus(false);
  }

  // 同步防截屏状态
  try { screenProtectionCb.checked = await window.api.getScreenProtection(); } catch {}

  updateStartBtn();
  scriptInput.addEventListener('input', updateStartBtn);
  document.addEventListener('keydown', handleGlobalKey);

  // 注册下载进度监听
  window.api.onDownloadProgress(onDownloadProgress);
  window.api.onImportStatus(onImportStatus);
}

function updateModelStatus(available) {
  modelAvailable = available;
  modelStatusIcon.textContent = available ? '✅' : '⚠️';
  modelStatusText.textContent = available
    ? '语音模型已就绪'
    : '语音模型未下载（仍可手动使用）— 点击⚙设置下载';
}

function updateStartBtn() {
  btnStartTeleprompter.disabled = scriptInput.value.trim().length === 0;
}

// ---- 视图切换 ----
function showView(v) {
  currentView = v;
  editorView.classList.toggle('active', v === 'editor');
  teleprompterView.classList.toggle('active', v === 'teleprompter');
}

function switchToTeleprompter() {
  const text = scriptInput.value.trim();
  if (!text) return;
  scriptText = text;
  matcher.setScript(scriptText);
  renderScript(scriptText, 0);
  teleprompterContent.scrollTop = 0;
  showView('teleprompter');
}

function switchToEditor() {
  if (isRecognizing) stopRecognition();
  if (isFocusMode)   setFocusMode(false);
  showView('editor');
}

// ---- 脚本渲染 ----
function renderScript(text, cursorPos) {
  textDisplay.innerHTML = '';
  charElements = [];
  let i = 0;
  for (const ch of text) {
    if (ch === '\n') {
      const br = document.createElement('span');
      br.className = 'para-break';
      br.dataset.idx = String(i);
      textDisplay.appendChild(br);
      charElements.push(br);
    } else {
      const span = document.createElement('span');
      span.className = 'char char-unread';
      span.textContent = ch;
      span.dataset.idx = String(i);
      textDisplay.appendChild(span);
      charElements.push(span);
    }
    i++;
  }
  updateHighlight(cursorPos, false);
}

function updateHighlight(cursorPos, smooth) {
  if (!charElements.length) return;
  let currentEl = null;
  for (const el of charElements) {
    if (el.classList.contains('para-break')) continue;
    const idx = parseInt(el.dataset.idx, 10);
    if (idx < cursorPos) {
      if (el.className !== 'char char-read')    el.className = 'char char-read';
    } else if (idx === cursorPos) {
      if (el.className !== 'char char-current') el.className = 'char char-current';
      currentEl = el;
    } else {
      if (el.className !== 'char char-unread')  el.className = 'char char-unread';
    }
  }
  if (currentEl) scrollToElement(currentEl, smooth);
}

function scrollToElement(el, smooth) {
  const c = teleprompterContent;
  const cr = c.getBoundingClientRect();
  const er = el.getBoundingClientRect();
  const top = c.scrollTop + (er.top - cr.top) - cr.height * 0.28;
  smooth ? c.scrollTo({ top, behavior: 'smooth' }) : (c.scrollTop = Math.max(0, top));
}

// ---- 语音识别 ----
async function startRecognition() {
  if (isRecognizing) return;
  if (!modelAvailable) {
    openSettings();
    return;
  }
  setStatus('idle', '初始化中...');
  const result = await window.api.startRecognition();
  if (!result.success) {
    setStatus('error', '模型加载失败: ' + (result.error || ''));
    return;
  }
  try {
    micStream = await navigator.mediaDevices.getUserMedia({
      audio: { sampleRate: { ideal: 16000 }, channelCount: { exact: 1 },
               echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false,
    });
  } catch (err) {
    setStatus('error', '无法访问麦克风：' + err.message);
    await window.api.stopRecognition();
    return;
  }
  const sr = micStream.getAudioTracks()[0].getSettings().sampleRate || 48000;
  audioContext = new AudioContext({ sampleRate: sr });
  try {
    await audioContext.audioWorklet.addModule('audio-processor.js');
  } catch (err) {
    setStatus('error', 'AudioWorklet 加载失败');
    micStream.getTracks().forEach(t => t.stop());
    await audioContext.close();
    audioContext = null; micStream = null;
    await window.api.stopRecognition();
    return;
  }
  audioWorkletNode = new AudioWorkletNode(audioContext, 'resample-processor', {
    processorOptions: { inputSampleRate: sr },
  });
  audioContext.createMediaStreamSource(micStream).connect(audioWorkletNode);
  audioWorkletNode.port.onmessage = onAudioChunk;
  isRecognizing = true;
  audioProcessing = false;
  btnToggleRec.classList.add('active');
  recIcon.textContent  = '⏸';
  recLabel.textContent = '暂停识别';
  setStatus('listening', '正在识别...');
}

async function stopRecognition() {
  if (!isRecognizing) return;
  isRecognizing = false;
  if (audioWorkletNode) { audioWorkletNode.port.onmessage = null; audioWorkletNode.disconnect(); audioWorkletNode = null; }
  if (audioContext)     { try { await audioContext.close(); } catch {} audioContext = null; }
  if (micStream)        { micStream.getTracks().forEach(t => t.stop()); micStream = null; }
  try { await window.api.stopRecognition(); } catch {}
  btnToggleRec.classList.remove('active');
  recIcon.textContent  = '▶';
  recLabel.textContent = '开始识别';
  setStatus('idle', '已暂停');
}

async function onAudioChunk(event) {
  if (!isRecognizing || audioProcessing) return;
  const { samples } = event.data;
  if (!samples?.length) return;
  audioProcessing = true;
  try {
    const result = await window.api.feedAudio(samples);
    if (result?.text) {
      const text = result.text.trim();
      if (text) {
        lastRecognized.textContent = text;
        const { cursor, advanced } = matcher.advance(text, result.isEndpoint);
        if (advanced) updateHighlight(cursor, true);
      }
    }
  } catch {}
  finally { audioProcessing = false; }
}

function setStatus(type, text) {
  recStatusDot.className  = 'dot dot-' + type;
  recStatusText.textContent = text;
}

// ---- 专注模式 ----
function setFocusMode(on) {
  isFocusMode = on;
  document.body.classList.toggle('focus-mode', on);
  btnFocusMode.classList.toggle('active', on);
}
function toggleFocusMode() { setFocusMode(!isFocusMode); }

// ---- 字体 ----
function setFontSize(size) {
  fontSize = Math.max(16, Math.min(80, size));
  fontSizeDisplay.textContent = fontSize;
  textDisplay.style.fontSize  = fontSize + 'px';
}

// ---- 手动移动 ----
function manualMove(delta) {
  if (!matcher || !scriptText) return;
  const cur = Math.max(0, Math.min(scriptText.length - 1, matcher.getCursor() + delta));
  matcher.cursor = cur;
  updateHighlight(cur, true);
}

// ════════════════════════════════════════════════
// 设置面板
// ════════════════════════════════════════════════
function openSettings() {
  isSettingsOpen = true;
  settingsOverlay.classList.remove('hidden');
  settingsPanel.classList.remove('hidden');
  btnSettings.classList.add('active');
  sensitivitySlider.value = sensitivityLevel;
  updateSensitivityUI(sensitivityLevel);
  renderModelList();
}

function closeSettings() {
  isSettingsOpen = false;
  settingsOverlay.classList.add('hidden');
  settingsPanel.classList.add('hidden');
  btnSettings.classList.remove('active');
}

// ════════════════════════════════════════════════
// 帮助面板
// ════════════════════════════════════════════════
function openHelp() {
  isHelpOpen = true;
  helpOverlay.classList.remove('hidden');
  helpPanel.classList.remove('hidden');
  btnHelp.classList.add('active');
}

function closeHelp() {
  isHelpOpen = false;
  helpOverlay.classList.add('hidden');
  helpPanel.classList.add('hidden');
  btnHelp.classList.remove('active');
}

function updateSensitivityUI(level) {
  const preset = SENSITIVITY_PRESETS[level - 1];
  sensitivityDesc.textContent = `${preset.label}：${preset.desc}`;
}

// ---- 模型列表渲染 ----
let modelsData = [];  // 从主进程拿到的模型状态
let downloadingId = null;

async function renderModelList() {
  try { modelsData = await window.api.getModels(); } catch { return; }
  modelList.innerHTML = '';
  for (const m of modelsData) {
    modelList.appendChild(buildModelCard(m));
  }
}

function buildModelCard(m) {
  const card = document.createElement('div');
  card.className = 'model-card' + (m.isActive ? ' is-active' : '');
  card.id = 'model-card-' + m.id;

  const isDownloading = downloadingId === m.id;

  card.innerHTML = `
    <div class="model-card-top">
      <span class="model-card-name">${m.name}</span>
      <span class="model-tag">${m.tag}</span>
    </div>
    <div class="model-desc">${m.desc}</div>
    <div class="model-size">${m.size}</div>
    ${isDownloading ? `
    <div class="model-progress-wrap" id="progress-wrap-${m.id}">
      <div class="model-progress-bar-bg"><div class="model-progress-bar-fill" id="progress-fill-${m.id}"></div></div>
      <div class="model-progress-text" id="progress-text-${m.id}">准备中…</div>
    </div>` : ''}
    <div class="model-actions" id="model-actions-${m.id}"></div>
  `;

  const actionsEl = card.querySelector(`#model-actions-${m.id}`);
  renderModelActions(actionsEl, m, isDownloading);
  return card;
}

function renderModelActions(el, m, isDownloading) {
  el.innerHTML = '';
  if (isDownloading) {
    const cancelBtn = document.createElement('button');
    cancelBtn.className = 'btn-model btn-model-cancel';
    cancelBtn.textContent = '取消下载';
    cancelBtn.onclick = async () => {
      await window.api.cancelDownload();
      downloadingId = null;
      renderModelList();
    };
    el.appendChild(cancelBtn);
    return;
  }
  if (!m.isDownloaded) {
    const dlBtn = document.createElement('button');
    dlBtn.className = 'btn-model btn-model-download';
    dlBtn.textContent = '下载模型';
    dlBtn.onclick = () => startModelDownload(m.id);
    el.appendChild(dlBtn);
  } else {
    if (m.isActive) {
      const cur = document.createElement('button');
      cur.className = 'btn-model btn-model-current';
      cur.textContent = '✓ 当前使用';
      cur.disabled = true;
      el.appendChild(cur);
    } else {
      const useBtn = document.createElement('button');
      useBtn.className = 'btn-model btn-model-use';
      useBtn.textContent = '切换使用';
      useBtn.onclick = () => switchModel(m.id);
      el.appendChild(useBtn);
    }
  }
}

async function startModelDownload(modelId) {
  downloadingId = modelId;
  renderModelList();
  const result = await window.api.startDownload(modelId);
  if (result.success) {
    downloadingId = null;
    await renderModelList();
    // 自动切换到刚下载的模型
    await switchModel(modelId);
  } else if (result.error !== '已取消') {
    downloadingId = null;
    renderModelList();
    alert('下载失败：' + result.error);
  }
}

function onDownloadProgress(data) {
  const { modelId, status, percent, message } = data;
  const fill = document.getElementById(`progress-fill-${modelId}`);
  const text = document.getElementById(`progress-text-${modelId}`);
  if (!fill || !text) return;

  fill.style.width = percent + '%';
  if (status === 'downloading') {
    text.textContent = message || `下载中 ${percent}%`;
  } else if (status === 'extracting') {
    text.textContent = message || '解压中…';
    fill.style.background = 'var(--green)';
  } else if (status === 'done') {
    text.textContent = '✓ 下载完成';
    fill.style.background = 'var(--green)';
    renderModelList();
  } else if (status === 'error') {
    text.textContent = '失败：' + (message || '');
    fill.style.background = 'var(--red)';
  }
}

function onImportStatus(msg) {
  if (importStatusText) {
    importStatusText.textContent = msg;
  }
}

async function switchModel(modelId) {
  if (isRecognizing) await stopRecognition();
  await window.api.setActiveModel(modelId);
  // 重新检查模型状态
  try { modelAvailable = await window.api.checkModel(); updateModelStatus(modelAvailable); } catch {}
  renderModelList();
}

// ---- 全局快捷键 ----
function handleGlobalKey(e) {
  if (isSettingsOpen) {
    if (e.key === 'Escape') { e.preventDefault(); closeSettings(); }
    return;
  }
  if (isHelpOpen) {
    if (e.key === 'Escape') { e.preventDefault(); closeHelp(); }
    return;
  }
  if (currentView !== 'teleprompter') return;
  switch (e.key) {
    case ' ':        e.preventDefault(); isRecognizing ? stopRecognition() : startRecognition(); break;
    case 'Escape':   e.preventDefault(); isFocusMode ? setFocusMode(false) : switchToEditor(); break;
    case '=': case '+': e.preventDefault(); setFontSize(fontSize + 2); break;
    case '-':        e.preventDefault(); setFontSize(fontSize - 2); break;
    case 'ArrowDown':  e.preventDefault(); manualMove(5);  break;
    case 'ArrowUp':    e.preventDefault(); manualMove(-5); break;
    case 'ArrowRight': e.preventDefault(); manualMove(1);  break;
    case 'ArrowLeft':  e.preventDefault(); manualMove(-1); break;
    case 'f': case 'F': e.preventDefault(); toggleFocusMode(); break;
  }
}

// ---- 事件绑定 ----
btnStartTeleprompter.addEventListener('click', switchToTeleprompter);
btnBack.addEventListener('click', switchToEditor);
btnClear.addEventListener('click', () => { scriptInput.value = ''; updateStartBtn(); });
btnToggleRec.addEventListener('click', () => isRecognizing ? stopRecognition() : startRecognition());
btnResetPos.addEventListener('click', () => {
  if (matcher) { matcher.reset(); teleprompterContent.scrollTop = 0; updateHighlight(0, false); }
});
btnFontInc.addEventListener('click', () => setFontSize(fontSize + 2));
btnFontDec.addEventListener('click', () => setFontSize(fontSize - 2));
opacitySlider.addEventListener('input', () => window.api.setOpacity(parseInt(opacitySlider.value) / 100));
alwaysOnTopCb.addEventListener('change', () => window.api.setAlwaysOnTop(alwaysOnTopCb.checked));
screenProtectionCb.addEventListener('change', async () => {
  await window.api.setScreenProtection(screenProtectionCb.checked);
});
btnMinimize.addEventListener('click', () => window.api.windowAction('minimize'));
btnClose.addEventListener('click',    () => window.api.windowAction('close'));
btnFocusMode.addEventListener('click', toggleFocusMode);
focusExitHint.addEventListener('click', () => setFocusMode(false));

// 设置面板事件
btnSettings.addEventListener('click', openSettings);
btnCloseSettings.addEventListener('click', closeSettings);
settingsOverlay.addEventListener('click', closeSettings);

// 主题切换
let currentTheme = localStorage.getItem('theme') || 'dark';
function applyTheme(theme) {
  currentTheme = theme;
  document.documentElement.setAttribute('data-theme', theme);
  btnTheme.textContent = theme === 'dark' ? '🌙' : '☀️';
  btnTheme.title = theme === 'dark' ? '切换到浅色主题' : '切换到深色主题';
  localStorage.setItem('theme', theme);
}
applyTheme(currentTheme);
btnTheme.addEventListener('click', () => applyTheme(currentTheme === 'dark' ? 'light' : 'dark'));

// GitHub 链接 (帮助页)
const btnGitHubLink = document.getElementById('btn-github-link');
btnGitHubLink.addEventListener('click', (e) => {
  e.preventDefault();
  window.api.openExternal('https://github.com/pyzskw/meeting-teleprompter');
});

// 帮助面板事件
btnHelp.addEventListener('click', openHelp);
btnCloseHelp.addEventListener('click', closeHelp);
helpOverlay.addEventListener('click', closeHelp);

btnOpenModelsDir.addEventListener('click', () => window.api.openModelsDir());

btnImportModel.addEventListener('click', async () => {
  btnImportModel.disabled = true;
  importStatusText.textContent = '请选择模型压缩包...';
  
  try {
    const result = await window.api.importLocalModel();
    if (result.cancelled) {
      importStatusText.textContent = '';
    } else if (result.success) {
      importStatusText.textContent = '导入成功！请从下方列表选择并使用。';
      await renderModelList();
      setTimeout(() => { importStatusText.textContent = ''; }, 3000);
    } else {
      importStatusText.textContent = '导入失败：' + result.error;
    }
  } catch (err) {
    importStatusText.textContent = '导入出错：' + err.message;
  } finally {
    btnImportModel.disabled = false;
  }
});

sensitivitySlider.addEventListener('input', () => {
  const v = parseInt(sensitivitySlider.value, 10);
  applySensitivity(v);
  updateSensitivityUI(v);
});

// ---- 启动 ----
init();
