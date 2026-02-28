# 提词器 (Meeting Teleprompter)

> 线上会议 / 演讲时使用的桌面提词器：贴入讲稿，语音识别自动跟读高亮，支持防截屏、专注模式与多款离线模型。  
> **Meeting teleprompter for Windows: paste your script, auto-follow by speech recognition, anti-capture, focus mode, offline ASR.**

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

---

## 功能特点

- **演讲稿 + 自动跟读**：粘贴或输入讲稿后，进入提词视图；开启语音识别后，会随你朗读自动高亮当前字并滚动，无需手动翻页。
- **防截屏（防偷窥）**：勾选「防截屏」后，在腾讯会议、Zoom、飞书等共享桌面时，**他人无法看到本窗口**，仅你自己可见。
- **专注模式**：一键隐藏标题栏与按钮，只保留文字和底部识别状态栏，可拖拽状态栏移动窗口；按 `F` 进入/退出，`Esc` 退出。
- **多款离线语音模型**：内置中文流式、中英双语、多方言等 [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) 模型，应用内下载或**本地导入 zip/tar.bz2**，网络不好也可用。
- **识别灵敏度可调**：在设置中 1～5 档调节，从「最保守」到「最灵敏」，适应不同语速与口音。
- **Windows 安装包**：提供可安装的 exe（NSIS），带自定义图标；亦可直接运行 `npm start` 开发/便携使用。

---

## 运行环境

- **Windows 10/11**（x64）
- **Node.js 18+**（开发/打包时）
- 麦克风（用于语音识别）

---

## 快速开始

### 1. 安装依赖并运行

```bash
git clone https://github.com/YOUR_USERNAME/meeting-teleprompter.git
cd meeting-teleprompter
npm install
npm start
```

### 2. 语音模型（首次使用）

- **应用内下载**：打开应用 → 右上角 **⚙ 设置** → 在「语音识别模型」中选择一款模型，点击「下载模型」。
- **本地导入**：若网络不佳，可从 [sherpa-onnx 发布页](https://github.com/k2-fsa/sherpa-onnx/releases) 下载对应模型的 `.tar.bz2` 或 `.zip`，在设置中点击「📥 导入」选择文件，解压后即可在列表中选择使用。

### 3. 基本使用

1. 在首页粘贴或输入讲稿，点击「开始提词」。
2. 在提词页点击「开始识别」或按 **空格键**，对着麦克风朗读；字幕会随识别结果自动高亮并滚动。
3. 需要重头来时点击「↺ 重置」。
4. 需要隐藏边框时按 **F** 进入专注模式；按 **Esc** 退出专注或返回编辑页。

更多说明见应用内 **❓ 帮助**。

---

## 打包成安装程序

```bash
npm run build
```

- 安装包输出：`dist/提词器 Setup 1.0.0.exe`
- 免安装版：`dist/win-unpacked/提词器.exe`

图标由 `build/icon.svg` 经 `npm run build:icon` 生成 `build/icon.ico`，打包时会自动执行。当前为未签名安装包，首次运行若遇 Windows 提示，选择「更多信息」→「仍要运行」即可。

**安装包体积**：约 150–200MB，主要来自 Electron（Chromium + Node 运行时）。语音模型**不包含**在安装包内，首次使用需在应用内下载或导入，可避免安装包过大。

---

## 快捷键（提词页）

| 按键 | 功能 |
|------|------|
| `Space` | 开始 / 暂停识别 |
| `Esc` | 退出专注模式或返回编辑 |
| `F` | 切换专注模式 |
| `↑` `↓` `←` `→` | 微调当前阅读位置 |
| `+` `-` | 放大 / 缩小字体 |

---

## 项目结构概览

```
├── main.js              # Electron 主进程：窗口、防截屏、模型加载、识别器、下载/导入
├── preload.js            # 预加载脚本，暴露 API 给渲染进程
├── src/
│   ├── index.html       # 界面结构（编辑/提词/设置/帮助）
│   ├── styles.css       # 样式
│   ├── renderer.js       # 渲染进程逻辑：UI、音频、匹配、设置/帮助
│   ├── text-matcher.js   # 讲稿与识别结果的模糊匹配与光标推进
│   └── audio-processor.js # AudioWorklet，麦克风重采样为 16kHz 送主进程
├── scripts/
│   ├── download-model.js # 命令行下载模型（可选）
│   └── build-icon.js     # SVG → ICO，供 electron-builder 使用
├── build/
│   └── icon.svg          # 应用图标源文件
├── models/               # 语音模型目录（应用内下载或导入后生成）
└── package.json
```

---

## 技术栈

- [Electron](https://www.electronjs.org/) — 桌面壳
- [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx)（[sherpa-onnx-node](https://www.npmjs.com/package/sherpa-onnx-node)）— 离线流式语音识别
- [koffi](https://github.com/Koromix/koffi) — 调用 Windows `SetWindowDisplayAffinity` 实现防截屏
- [electron-builder](https://www.electron.build/) — 打包 Windows 安装程序

---

## 许可证

[MIT](LICENSE)。你可自由使用、修改与再分发，保留版权与许可声明即可。
