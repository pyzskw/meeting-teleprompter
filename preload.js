const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  // 窗口控制
  openExternal:        (url)  => ipcRenderer.invoke('open-external', url),
  windowAction:        (a)    => ipcRenderer.invoke('window-action', a),
  setAlwaysOnTop:      (v)    => ipcRenderer.invoke('set-always-on-top', v),
  setOpacity:          (v)    => ipcRenderer.invoke('set-opacity', v),
  getScreenProtection: ()     => ipcRenderer.invoke('get-screen-protection'),
  setScreenProtection: (v)    => ipcRenderer.invoke('set-screen-protection', v),

  // 识别
  checkModel:          ()     => ipcRenderer.invoke('check-model'),
  startRecognition:    ()     => ipcRenderer.invoke('start-recognition'),
  stopRecognition:     ()     => ipcRenderer.invoke('stop-recognition'),
  feedAudio:           (s)    => ipcRenderer.invoke('feed-audio', s),

  // 模型管理
  getModels:           ()     => ipcRenderer.invoke('get-models'),
  setActiveModel:      (id)   => ipcRenderer.invoke('set-active-model', id),
  startDownload:       (id)   => ipcRenderer.invoke('start-download', id),
  cancelDownload:      ()     => ipcRenderer.invoke('cancel-download'),
  getModelDir:         ()     => ipcRenderer.invoke('get-model-dir'),
  importLocalModel:    ()     => ipcRenderer.invoke('import-local-model'),
  openModelsDir:       ()     => ipcRenderer.invoke('open-models-dir'),

  // 下载/导入进度事件
  onDownloadProgress: (cb)   => {
    const handler = (_e, data) => cb(data);
    ipcRenderer.on('download-progress', handler);
    return () => ipcRenderer.removeListener('download-progress', handler);
  },
  onImportStatus: (cb) => {
    const handler = (_e, msg) => cb(msg);
    ipcRenderer.on('import-status', handler);
    return () => ipcRenderer.removeListener('import-status', handler);
  },
});
