/**
 * AudioWorkletProcessor - 在 AudioWorklet 线程中运行
 * 将浏览器采集的任意采样率音频降采样到 16kHz 单声道 Float32，
 * 每 100ms 通过 port.postMessage 发送给渲染进程
 */
class ResampleProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.targetSampleRate = 16000;
    this.inputSampleRate = options.processorOptions?.inputSampleRate || sampleRate;
    this.ratio = this.inputSampleRate / this.targetSampleRate;
    this.buffer = [];
    // 每 100ms 发送一次：16000 * 0.1 = 1600 samples
    this.sendThreshold = Math.round(this.targetSampleRate * 0.1);
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0] || input[0].length === 0) return true;

    const channelData = input[0];

    // 线性插值降采样
    const outputLength = Math.floor(channelData.length / this.ratio);
    for (let i = 0; i < outputLength; i++) {
      const srcIdx = i * this.ratio;
      const idx0 = Math.floor(srcIdx);
      const idx1 = Math.min(idx0 + 1, channelData.length - 1);
      const frac = srcIdx - idx0;
      this.buffer.push(channelData[idx0] * (1 - frac) + channelData[idx1] * frac);
    }

    if (this.buffer.length >= this.sendThreshold) {
      const chunk = new Float32Array(this.buffer.splice(0, this.sendThreshold));
      this.port.postMessage({ type: 'audio', samples: chunk }, [chunk.buffer]);
    }

    // 输出静音（不把麦克风音频传到 destination）
    return true;
  }
}

registerProcessor('resample-processor', ResampleProcessor);
