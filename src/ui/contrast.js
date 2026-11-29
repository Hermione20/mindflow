/**
 * contrast.js — 背景亮度感知 + WCAG 对比度自适应
 *
 * 思路（对应“节点透明度较高时字体必须与背景有对比度”）：
 *   1. 背景图加载后，降采样到一张小画布并缓存像素（避免每帧读大图）。
 *   2. 按 background-size: cover 的映射关系，把节点屏幕坐标换算成图片像素坐标。
 *   3. 取节点覆盖区域多个采样点，用 WCAG 公式算相对亮度并加权平均。
 *   4. 以「保持玻璃尽可能透明」为目标，在两套方案中寻找满足 4.5:1 对比度所需的最小着色浓度：
 *        A. 浅色着色 + 深色文字
 *        B. 深色着色 + 浅色文字
 *      取所需 alpha 更小的一套，写入节点 CSS 变量。
 *   5. 跨域图片无法读取像素时（canvas 被污染），退回保守方案 B + 较高 alpha。
 */

const DARK_TEXT = { rgb: [20, 35, 45], lum: 0.0175, label: '#14232d', shadow: '0 1px 2px rgba(255,255,255,.55)' };
const LIGHT_TEXT = { rgb: [250, 249, 255], lum: 0.947, label: '#faf9ff', shadow: '0 1px 8px rgba(0,0,0,.65)' };
const LIGHT_TINT = { rgb: '255, 255, 255', lum: 1 };
const DARK_TINT = { rgb: '10, 24, 34', lum: 0.012 };

const MIN_ALPHA = 0.08;
const MAX_ALPHA = 0.9;
const TARGET_RATIO = 4.5; // WCAG AA 正文标准

/** sRGB 通道 → 线性光 */
function channelToLinear(value) {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** 单像素相对亮度 */
function pixelLuminance(r, g, b) {
  return 0.2126 * channelToLinear(r) + 0.7152 * channelToLinear(g) + 0.0722 * channelToLinear(b);
}

/** WCAG 对比度 */
function contrastRatio(l1, l2) {
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

/** 从 CSS 渐变字符串中提取颜色并估算平均亮度（无像素可读时的降级方案） */
function estimateGradientLuminance(source) {
  const colors = [];
  const hexPattern = /#([0-9a-f]{6}|[0-9a-f]{3})\b/gi;
  const rgbPattern = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/gi;
  let match;
  while ((match = hexPattern.exec(source)) && colors.length < 8) {
    let hex = match[1];
    if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('');
    colors.push(pixelLuminance(
      parseInt(hex.slice(0, 2), 16),
      parseInt(hex.slice(2, 4), 16),
      parseInt(hex.slice(4, 6), 16)
    ));
  }
  while ((match = rgbPattern.exec(source)) && colors.length < 8) {
    colors.push(pixelLuminance(Number(match[1]), Number(match[2]), Number(match[3])));
  }
  if (!colors.length) return 0.12;
  return colors.reduce((sum, value) => sum + value, 0) / colors.length;
}

/** 寻找达到目标对比度的最小着色 alpha */
function minimumAlpha(backdropLum, tintLum, textLum) {
  for (let a = MIN_ALPHA; a <= MAX_ALPHA + 0.001; a += 0.04) {
    const effective = backdropLum * (1 - a) + tintLum * a;
    if (contrastRatio(effective, textLum) >= TARGET_RATIO) return a;
  }
  return MAX_ALPHA;
}

export class ContrastGuard {
  constructor({ map, camera, nodeView }) {
    this.map = map;
    this.camera = camera;
    this.nodeView = nodeView;

    this.pixels = null;      // { data, width, height }
    this.imageMeta = null;   // { width, height } 原始图尺寸
    this.tainted = false;    // 跨域无法采样
    this.baseLuminance = 0.12; // 默认星云背景的近似亮度
  }

  /** 背景变化时调用：img 为已解码的 HTMLImageElement，渐变时为 null */
  setBackgroundImage(img, source) {
    this.pixels = null;
    this.imageMeta = null;
    this.tainted = false;
    this.baseLuminance = /gradient/i.test(source || '')
      ? estimateGradientLuminance(source)
      : 0.12;

    if (!img || !img.naturalWidth) return;

    this.imageMeta = { width: img.naturalWidth, height: img.naturalHeight };
    try {
      const SAMPLE_W = 160;
      const SAMPLE_H = Math.max(1, Math.round((SAMPLE_W * img.naturalHeight) / img.naturalWidth));
      const canvas = document.createElement('canvas');
      canvas.width = SAMPLE_W;
      canvas.height = SAMPLE_H;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, SAMPLE_W, SAMPLE_H);
      const { data } = ctx.getImageData(0, 0, SAMPLE_W, SAMPLE_H);
      this.pixels = { data, width: SAMPLE_W, height: SAMPLE_H };
    } catch (error) {
      // 跨域图片：无法读取像素，使用保守方案
      this.tainted = true;
      console.info('[MindFlow] 背景图跨域，已启用保守对比度方案');
    }
  }

  /** 屏幕坐标 → 背景图归一化坐标（模拟 background-size: cover） */
  toImageNormalized(sx, sy, viewportW, viewportH) {
    const { width: iw, height: ih } = this.imageMeta;
    const scale = Math.max(viewportW / iw, viewportH / ih);
    const renderW = iw * scale;
    const renderH = ih * scale;
    const offsetX = (viewportW - renderW) / 2;
    const offsetY = (viewportH - renderH) / 2;
    return {
      nx: Math.min(1, Math.max(0, (sx - offsetX) / renderW)),
      ny: Math.min(1, Math.max(0, (sy - offsetY) / renderH)),
    };
  }

  /** 采样某屏幕点的背景亮度 */
  sampleLuminance(sx, sy, viewportW, viewportH) {
    if (!this.pixels) return this.baseLuminance;
    const { nx, ny } = this.toImageNormalized(sx, sy, viewportW, viewportH);
    const px = Math.min(this.pixels.width - 1, Math.max(0, Math.floor(nx * this.pixels.width)));
    const py = Math.min(this.pixels.height - 1, Math.max(0, Math.floor(ny * this.pixels.height)));
    const index = (py * this.pixels.width + px) * 4;
    const { data } = this.pixels;
    return pixelLuminance(data[index], data[index + 1], data[index + 2]);
  }

  /** 计算并写入每个节点的自适应样式 */
  update(viewportW, viewportH) {
    // 全局亮度：3×3 网格采样，用于让工具栏 / 设置面板在亮背景上切换为深色文字
    let globalLuminance = 0;
    for (let gx = 0; gx < 3; gx++) {
      for (let gy = 0; gy < 3; gy++) {
        globalLuminance += this.sampleLuminance(
          (viewportW * (gx + 0.5)) / 3,
          (viewportH * (gy + 0.5)) / 3,
          viewportW,
          viewportH
        );
      }
    }
    globalLuminance /= 9;
    document.body.classList.toggle('on-light-bg', globalLuminance > 0.45);

    for (const node of this.map.nodes.values()) {
      const entry = this.nodeView.elements.get(node.id);
      if (!entry) continue;

      const screen = this.camera.toScreen(node.x, node.y, viewportW, viewportH);
      const halfW = (entry.body.offsetWidth || 120) * this.camera.zoom * 0.5;
      const halfH = (entry.body.offsetHeight || 54) * this.camera.zoom * 0.5;

      // 中心 + 四角采样，避免局部亮斑误判
      const samples = [
        [0, 0],
        [-0.42, -0.42], [0.42, -0.42],
        [-0.42, 0.42], [0.42, 0.42],
      ];
      let luminance = 0;
      for (const [ox, oy] of samples) {
        luminance += this.sampleLuminance(
          screen.x + ox * halfW,
          screen.y + oy * halfH,
          viewportW,
          viewportH
        );
      }
      luminance /= samples.length;

      // 跨域 / 无背景：使用保守深色着色方案
      if (this.tainted) luminance = Math.max(luminance, 0.55);

      const alphaLightTint = minimumAlpha(luminance, LIGHT_TINT.lum, DARK_TEXT.lum);
      const alphaDarkTint = minimumAlpha(luminance, DARK_TINT.lum, LIGHT_TEXT.lum);

      let tint, text, alpha;
      if (alphaLightTint <= alphaDarkTint) {
        tint = LIGHT_TINT;
        text = DARK_TEXT;
        alpha = alphaLightTint;
      } else {
        tint = DARK_TINT;
        text = LIGHT_TEXT;
        alpha = alphaDarkTint;
      }

      // 轻微向下取整，保留玻璃通透感；最差情况下由 MAX_ALPHA 兜底
      alpha = Math.round(alpha * 25) / 25;

      this.nodeView.setContrast(node.id, {
        textColor: text.label,
        textShadow: text.shadow,
        tintRgb: tint.rgb,
        tintAlpha: alpha.toFixed(3),
        metaColor: text === DARK_TEXT ? 'rgba(20, 35, 45, .8)' : 'rgba(255, 255, 255, .85)',
      });
    }
  }
}
