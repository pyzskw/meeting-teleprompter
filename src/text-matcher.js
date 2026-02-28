/**
 * 文字匹配算法
 * 将语音识别结果与演讲稿进行模糊匹配，推进阅读位置
 *
 * 核心策略：
 *   - 允许识别文字在"光标后 maxLeadChars 字"范围内开始匹配（容错识别滞后）
 *   - 但禁止从超过 maxLeadChars 的位置开始（防止一下子跳到后面相似句子）
 *   - 匹配结束位置不限，可以到 windowSize 内
 */
class TextMatcher {
  constructor() {
    this.script  = '';
    this.cursor  = 0;
    this.windowSize   = 100; // 从光标起，匹配结束位置最多到这里
    this.maxLeadChars = 20;  // 匹配起始偏移：最多允许光标后 20 个「有效字」处开始
    this.skipTolerance = 3;  // longestCommonPrefix 中，脚本侧最多跳过几个字
    this.minMatchLen  = 2;   // 至少匹配几个有效字才推进
    this.minRatio     = 0.45;// 识别内容至少有这么多比例对上脚本
  }

  setScript(text) {
    this.script = this.normalize(text);
    this.cursor = 0;
  }

  reset() {
    this.cursor = 0;
  }

  normalize(text) {
    return text.replace(/[ \t\r]+/g, ' ');
  }

  /** 去除标点和空格，只保留汉字和字母数字 */
  strip(text) {
    return text.replace(/[\s\p{P}]/gu, '').toLowerCase();
  }

  /**
   * 处理识别结果，推进光标
   * @returns {{ cursor: number, advanced: boolean }}
   */
  advance(recognizedText, isFinal) {
    if (!recognizedText || !this.script) return { cursor: this.cursor, advanced: false };

    const recStripped = this.strip(recognizedText);
    if (recStripped.length < this.minMatchLen) return { cursor: this.cursor, advanced: false };

    // 取光标后 windowSize 个原始字符做搜索窗口
    const winEnd    = Math.min(this.cursor + this.windowSize, this.script.length);
    const winOrig   = this.script.slice(this.cursor, winEnd);
    const winStrip  = this.strip(winOrig);
    if (winStrip.length < this.minMatchLen) return { cursor: this.cursor, advanced: false };

    let bestEndOrig = null;   // 最佳匹配的结束偏移（在 winOrig 中）
    let bestScore   = 0;

    // 在窗口 stripped 的前 maxLeadChars 位置处，尝试作为匹配起点
    const maxStart = Math.min(this.maxLeadChars, winStrip.length - this.minMatchLen);
    for (let startIdx = 0; startIdx <= maxStart; startIdx++) {
      const { matchLen, recMatchLen } = this.fuzzyMatch(
        recStripped,
        winStrip.slice(startIdx)
      );
      if (matchLen < this.minMatchLen) continue;

      const ratio = recMatchLen / recStripped.length;
      if (ratio < this.minRatio) continue;

      // 分数：更长的匹配 + 偏好从光标处就能对上（startIdx 越小越好）
      const score = matchLen * (1 - startIdx / (this.maxLeadChars + 1) * 0.3);
      if (score > bestScore) {
        bestScore   = score;
        bestEndOrig = this.strippedIndexToOriginal(winOrig, startIdx + matchLen);
      }
    }

    if (bestEndOrig === null || bestEndOrig <= 0) return { cursor: this.cursor, advanced: false };

    const newCursor = this.cursor + bestEndOrig;
    if (newCursor <= this.cursor) return { cursor: this.cursor, advanced: false };

    this.cursor = newCursor;
    return { cursor: this.cursor, advanced: true };
  }

  /**
   * 模糊匹配算法（容忍识别结果中的错字、多字、漏字）
   * a = 识别内容（stripped）
   * b = 脚本窗口（stripped）
   * 返回：
   *   matchLen    - 在 b 中消耗的字符数（用于定位结束位置）
   *   recMatchLen - 在 a 中匹配的字符数（用于计算 ratio）
   */
  fuzzyMatch(a, b) {
    let i = 0, j = 0;
    let recMatchLen = 0;
    let maxJ = -1;

    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) {
        recMatchLen++;
        maxJ = j;
        i++;
        j++;
      } else {
        // 在 skipTolerance 范围内向前看，寻找最小错位匹配（替换/漏字/多字）
        let found = false;
        for (let searchLen = 1; searchLen <= this.skipTolerance; searchLen++) {
          for (let skipA = 0; skipA <= searchLen; skipA++) {
            let skipB = searchLen - skipA;
            if (i + skipA < a.length && j + skipB < b.length && a[i + skipA] === b[j + skipB]) {
              i += skipA;
              j += skipB;
              found = true;
              break;
            }
          }
          if (found) break;
        }
        
        if (!found) {
          // 如果窗口内找不到匹配，可能是大段识别错误。
          // 容忍 a (识别结果) 中的杂音，只需跳过 a 当前字符，继续匹配 b 的当前字符。
          // 只要最终 recMatchLen / a.length 满足 minRatio，这就是合法的匹配。
          i++;
        }
      }
    }
    
    return { matchLen: maxJ + 1, recMatchLen };
  }

  /**
   * 将 stripped 中的第 strippedIdx 个有效字，映射回 original 中的偏移（结束位置）
   */
  strippedIndexToOriginal(original, strippedIdx) {
    let count = 0;
    for (let i = 0; i < original.length; i++) {
      if (/[\s\p{P}]/u.test(original[i])) continue;
      count++;
      if (count >= strippedIdx) return i + 1;
    }
    return original.length;
  }

  getCursor() {
    return this.cursor;
  }
}

if (typeof window !== 'undefined') window.TextMatcher = TextMatcher;
if (typeof module !== 'undefined')  module.exports = TextMatcher;
