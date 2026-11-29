/**
 * contrast.js — 色彩理论驱动的对比度自适应
 *
 * 流程：
 *   1. 背景图降采样为 160px 小画布并缓存像素（按 cover 映射屏幕坐标）。
 *   2. 采样节点中心 + 四角，得到背景平均 RGB 与 WCAG 相对亮度。
 *   3. 先按「保持玻璃尽可能通透」选出着色方案（浅色着色/深色着色）与最小 alpha。
 *   4. 以背景主色相为锚点，用互补色 / 分裂互补 / 邻近色 / 分支强调色生成候选文字色，
 *      在 HSL 明度维度上搜索，结合 WCAG 对比度与色相和谐度打分，选出最佳颜色。
 *      因此文字不再只有黑白，而是与背景形成有设计感的色彩对比。
 *   5. 单击聚焦的节点会额外提升着色浓度，状态持续到再次单击。
 */

import { PALETTE } from '../config.js';

// 取自 Liquid Glass Style Reference：Salt Mist / Deep Sea Scene
const LIGHT_TINT = { rgb: [239, 245, 242], lum: 0.868 };
const DARK_TINT = { rgb: [37, 65, 74], lum: 0.048 };

// 白字灰蒙板：中性冷灰。背景亮时用深灰、背景暗时用浅灰，
// 只把照片压成一层"灰玻璃"，不改变照片本身的清晰度。
const VEIL_LIGHT = { rgb: [158, 166, 176] };
const VEIL_DARK = { rgb: [64, 70, 78] };

const MIN_ALPHA = 0.02; // 常态近乎全透明，让背景清晰可见
const MAX_ALPHA = 0.9;
const TARGET_RATIO = 4.5; // WCAG AA 正文标准

/* ----------------------------------------------------------
   颜色数学
   ---------------------------------------------------------- */
function channelToLinear(value) {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function relativeLuminance(r, g, b) {
  return 0.2126 * channelToLinear(r) + 0.7152 * channelToLinear(g) + 0.0722 * channelToLinear(b);
}

function contrastRatio(l1, l2) {
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function rgbToHsl(r, g, b) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;
  let h = 0;
  if (delta) {
    if (max === rn) h = ((gn - bn) / delta) % 6;
    else if (max === gn) h = (bn - rn) / delta + 2;
    else h = (rn - gn) / delta + 4;
  }
  h = (h * 60 + 360) % 360;
  const l = (max + min) / 2;
  const s = delta === 0 ? 0 : delta / (1 - Math.abs(2 * l - 1));
  return { h, s, l };
}

function hslToRgb(h, s, l) {
  const hue = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hue < 60) [r, g, b] = [c, x, 0];
  else if (hue < 120) [r, g, b] = [x, c, 0];
  else if (hue < 180) [r, g, b] = [0, c, x];
  else if (hue < 240) [r, g, b] = [0, x, c];
  else if (hue < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [
    Math.round((r + m) * 255),
    Math.round((g + m) * 255),
    Math.round((b + m) * 255),
  ];
}

function hexToRgb(hex) {
  const value = hex.replace('#', '');
  return [
    parseInt(value.slice(0, 2), 16),
    parseInt(value.slice(2, 4), 16),
    parseInt(value.slice(4, 6), 16),
  ];
}

function estimateGradientRGB(source) {
  const colors = [];
  const hexPattern = /#([0-9a-f]{6}|[0-9a-f]{3})\b/gi;
  const rgbPattern = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/gi;
  let match;
  while ((match = hexPattern.exec(source)) && colors.length < 8) {
    let hex = match[1];
    if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('');
    colors.push(hexToRgb(hex));
  }
  while ((match = rgbPattern.exec(source)) && colors.length < 8) {
    colors.push([Number(match[1]), Number(match[2]), Number(match[3])]);
  }
  if (!colors.length) return null;
  return [0, 1, 2].map((i) => Math.round(colors.reduce((s, c) => s + c[i], 0) / colors.length));
}

/** 达到目标对比度所需的最小着色 alpha */
function minimumAlpha(backdropLum, tintLum, targetLum) {
  for (let a = MIN_ALPHA; a <= MAX_ALPHA + 0.001; a += 0.02) {
    const effective = backdropLum * (1 - a) + tintLum * a;
    if (contrastRatio(effective, targetLum) >= TARGET_RATIO) return a;
  }
  return MAX_ALPHA;
}

/**
 * 第一性原理求解：在「字体清晰」与「背景可见」之间找最优解。
 *
 * 目标 = 对比度收益 − 遮盖惩罚
 *   - 字体清晰：文字与「着色后底色」的 WCAG 对比度 ≥ 4.5，越高越好（封顶避免过冲）
 *   - 背景可见：着色 alpha 越低越好（背景透出越多）；柔雾/实体按材质预期处理
 *   - 强调用文字阴影补强对比，而不是一味加厚着色
 */
function optimizeSurface({ backdropRgb, hue, accentHue, accentHex, style, focused }) {
  const appearance = style?.appearance ?? 'clear';
  const tintStrength = style?.tintStrength ?? 1;
  const textMode = style?.textMode ?? 'auto';

  // 实体表面：固定纸白底 + 墨色字，不参与透明度优化
  if (appearance === 'solid') {
    return {
      tint: { rgb: [252, 252, 250], lum: 0.98 },
      alpha: 1,
      textOverride: '#202929',
      strategy: 'solid-ink',
      ratio: 14,
    };
  }

  // 常态材质：白字 + 中性灰蒙板（对齐 StyleKit liquid-glass showcase）
  // 照片保持原始清晰度，只覆一层灰；灰的深浅跟着背景亮度走，
  // 背景越亮蒙板越深，让白字始终"浮"在灰玻璃上，而不是被雪地吃掉。
  if (textMode === 'white') {
    const backdropLum = relativeLuminance(...backdropRgb);
    const useDarkVeil = backdropLum > 0.18;
    const veil = useDarkVeil ? VEIL_DARK : VEIL_LIGHT;
    const veilLum = relativeLuminance(...veil.rgb);

    let alpha = 0.12;
    for (; alpha < 0.44; alpha += 0.02) {
      const effective = backdropLum * (1 - alpha) + veilLum * alpha;
      if (contrastRatio(effective, 1) >= TARGET_RATIO) break;
    }
    alpha = Math.min(0.44, alpha);
    const effectiveLum = backdropLum * (1 - alpha) + veilLum * alpha;
    const ratio = contrastRatio(effectiveLum, 1);

    return {
      tint: veil,
      alpha: Math.round(alpha * 50) / 50,
      text: {
        hex: '#ffffff',
        rgb: [255, 255, 255],
        ratio,
        strategy: useDarkVeil ? 'white-veil-dark' : 'white-veil-light',
        // 白字的通透感来自"细描边 + 柔和暗影"，而不是把整块面板做实
        shadow: '0 1px 2px rgba(0, 0, 0, 0.4), 0 2px 16px rgba(0, 0, 0, 0.32)',
      },
      strategy: useDarkVeil ? 'white-veil-dark' : 'white-veil-light',
      ratio,
    };
  }

  const backdropLum = relativeLuminance(...backdropRgb);
  const alphaLight = minimumAlpha(backdropLum, LIGHT_TINT.lum, 0.0175);
  const alphaDark = minimumAlpha(backdropLum, DARK_TINT.lum, 0.947);
  const preferDark = alphaLight <= alphaDark;
  const tint = preferDark ? LIGHT_TINT : DARK_TINT;
  const baseAlpha = Math.min(alphaLight, alphaDark);

  // 材质对最低着色的影响：清透最省，柔雾/着色允许更高覆盖
  const materialFloor = appearance === 'frost' ? 0.12 : appearance === 'tinted' ? 0.2 : 0.02;
  let alpha = Math.max(baseAlpha, materialFloor) * tintStrength;

  // 在候选 alpha 上做小范围搜索，选性价比最高者
  let best = null;
  for (let a = Math.max(MIN_ALPHA, alpha - 0.1); a <= Math.min(MAX_ALPHA, alpha + 0.16); a += 0.02) {
    const effective = backdropRgb.map((v, i) => v * (1 - a) + tint.rgb[i] * a);
    const candidate = pickTextColor(effective, hue, preferDark, accentHue);
    // 对比度封顶 6，遮盖惩罚按 alpha 平方（越透越受奖励）
    const clarity = Math.min(candidate.ratio, 6);
    const visibility = 1 - Math.pow(a, 1.5);
    const score = clarity * 0.62 + visibility * 1.45;
    if (!best || score > best.score) best = { ...candidate, alpha: a, score, effective };
  }

  // textMode 强制覆盖
  let text = best;
  if (textMode === 'light' || textMode === 'dark') {
    const forceDark = textMode === 'dark';
    const forced = pickTextColor(best.effective, hue, forceDark, accentHue);
    text = { ...forced, alpha: best.alpha, strategy: `forced-${textMode}` };
  } else if (textMode === 'accent') {
    text = { ...text, hex: accentHex ?? text.hex, strategy: 'accent' };
  }

  if (focused) text.alpha = Math.min(0.95, text.alpha + 0.24);

  return {
    tint,
    alpha: Math.round(text.alpha * 50) / 50,
    text,
    strategy: text.strategy,
    ratio: text.ratio,
  };
}

/**
 * 基于色彩理论挑选文字颜色
 * @param {number[]} backdropRgb 节点背后的实际背景色（已混合着色）
 * @param {number} hue 背景主色相
 * @param {boolean} preferDark 倾向深色文字（浅色着色方案）
 * @param {number} accentHue 当前节点的分支强调色相
 */
function pickTextColor(backdropRgb, hue, preferDark, accentHue) {
  const backdropLum = relativeLuminance(...backdropRgb);
  // 背景主色相策略权重更高，让文字颜色明显跟随背景变化；分支色只做轻微倾向
  const strategies = [
    { hue: hue + 180, bonus: 0.58, name: 'complementary' },
    { hue: hue + 150, bonus: 0.4, name: 'split' },
    { hue: hue + 210, bonus: 0.4, name: 'split' },
    { hue: hue + 30, bonus: 0.34, name: 'analogous' },
    { hue: hue - 30, bonus: 0.34, name: 'analogous' },
    { hue: accentHue, bonus: 0.18, name: 'accent' },
    { hue: 0, saturation: 0, bonus: 0, name: 'neutral' },
  ];

  const lightnessRange = preferDark
    ? [0.08, 0.12, 0.16, 0.2, 0.24, 0.28, 0.32, 0.36]
    : [0.62, 0.68, 0.74, 0.8, 0.86, 0.92, 0.96];

  let best = null;
  for (const strategy of strategies) {
    // 保持色彩可感知度，同时不过度霓虹
    const saturation = strategy.saturation ?? (preferDark ? 0.42 : 0.48);
    for (const lightness of lightnessRange) {
      const rgb = strategy.saturation === 0
        ? hslToRgb(0, 0, preferDark ? lightness : lightness)
        : hslToRgb(strategy.hue, saturation, lightness);
      const ratio = contrastRatio(backdropLum, relativeLuminance(...rgb));
      if (ratio < TARGET_RATIO) continue;
      // 对比度封顶到 5.5：达标后色相和谐度主导，文字颜色对背景变化更敏感
      const score = Math.min(ratio, 5.5) + strategy.bonus * 2.2;
      if (!best || score > best.score) {
        best = { rgb, ratio, score, strategy: strategy.name, lightness };
      }
    }
  }

  // 极端背景（着色已到上限仍不足 4.5）时取对比度最大的候选
  if (!best) {
    for (const strategy of strategies) {
      for (const lightness of lightnessRange) {
        const rgb = strategy.saturation === 0
          ? hslToRgb(0, 0, lightness)
          : hslToRgb(strategy.hue, strategy.saturation ?? 0.28, lightness);
        const ratio = contrastRatio(backdropLum, relativeLuminance(...rgb));
        if (!best || ratio > best.ratio) best = { rgb, ratio, score: ratio, strategy: strategy.name, lightness };
      }
    }
  }

  const [r, g, b] = best.rgb;
  const hex = `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  const shadowColor = preferDark ? '255,255,255' : '0,0,0';
  // 节点常态近乎全透明，文字直接落在照片上：
  // 一层贴身描边固定笔画边缘，一层柔光负责把文字从背景纹理里"抬"起来
  return {
    hex,
    rgb: best.rgb,
    ratio: best.ratio,
    strategy: best.strategy,
    shadow: `0 1px 2px rgba(${shadowColor},${preferDark ? 0.55 : 0.5}), 0 1px 10px rgba(${shadowColor},${preferDark ? 0.45 : 0.55})`,
  };
}

/* ----------------------------------------------------------
   主类
   ---------------------------------------------------------- */
export class ContrastGuard {
  constructor({ map, camera, nodeView }) {
    this.map = map;
    this.camera = camera;
    this.nodeView = nodeView;

    this.pixels = null;
    this.imageMeta = null;
    this.tainted = false;
    this.baseRgb = [18, 20, 36]; // 默认星云背景
  }

  setBackgroundImage(img, source) {
    this.pixels = null;
    this.imageMeta = null;
    this.tainted = false;
    this.baseRgb = /gradient/i.test(source || '')
      ? (estimateGradientRGB(source) ?? [18, 20, 36])
      : [18, 20, 36];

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
      this.pixels = { data: ctx.getImageData(0, 0, SAMPLE_W, SAMPLE_H).data, width: SAMPLE_W, height: SAMPLE_H };
    } catch {
      this.tainted = true;
      this.baseRgb = [18, 20, 36];
      console.info('[MindFlow] 背景图跨域，已启用保守对比度方案');
    }
  }

  toImageNormalized(sx, sy, viewportW, viewportH) {
    const { width: iw, height: ih } = this.imageMeta;
    const scale = Math.max(viewportW / iw, viewportH / ih);
    const renderW = iw * scale;
    const renderH = ih * scale;
    return {
      nx: Math.min(1, Math.max(0, (sx - (viewportW - renderW) / 2) / renderW)),
      ny: Math.min(1, Math.max(0, (sy - (viewportH - renderH) / 2) / renderH)),
    };
  }

  /** 采样背景 RGB（而非仅亮度），供色相计算使用 */
  sampleRgb(sx, sy, viewportW, viewportH) {
    if (!this.pixels) return this.baseRgb;
    const { nx, ny } = this.toImageNormalized(sx, sy, viewportW, viewportH);
    const px = Math.min(this.pixels.width - 1, Math.max(0, Math.floor(nx * this.pixels.width)));
    const py = Math.min(this.pixels.height - 1, Math.max(0, Math.floor(ny * this.pixels.height)));
    const index = (py * this.pixels.width + px) * 4;
    return [this.pixels.data[index], this.pixels.data[index + 1], this.pixels.data[index + 2]];
  }

  update(viewportW, viewportH) {
    // 全局平均色 → 决定是否让工具栏 / 面板切换亮色模式
    let globalRgb = [0, 0, 0];
    for (let gx = 0; gx < 3; gx++) {
      for (let gy = 0; gy < 3; gy++) {
        const rgb = this.sampleRgb(
          (viewportW * (gx + 0.5)) / 3,
          (viewportH * (gy + 0.5)) / 3,
          viewportW,
          viewportH
        );
        globalRgb = globalRgb.map((v, i) => v + rgb[i] / 9);
      }
    }
    document.body.classList.toggle(
      'on-light-bg',
      relativeLuminance(...globalRgb) > 0.33
    );

    for (const node of this.map.nodes.values()) {
      const entry = this.nodeView.elements.get(node.id);
      if (!entry) continue;

      const screen = this.camera.toScreen(node.x, node.y, viewportW, viewportH);
      // 使用创建时缓存的基准尺寸，避免每帧 offsetWidth 触发同步布局（拖动卡顿主因之一）
      const sizeFactor = this.nodeView.getSizeFactor(node.id);
      const halfW = (entry.baseW || 120) * sizeFactor * this.camera.zoom * 0.5;
      const halfH = (entry.baseH || 54) * sizeFactor * this.camera.zoom * 0.5;
      // 9 点采样：中心 + 四角 + 四边中点，更敏锐捕捉局部背景色变化
      const samplePoints = [
        [0, 0],
        [-0.44, -0.44], [0, -0.44], [0.44, -0.44],
        [-0.44, 0], [0.44, 0],
        [-0.44, 0.44], [0, 0.44], [0.44, 0.44],
      ];

      let avg = [0, 0, 0];
      for (const [ox, oy] of samplePoints) {
        const rgb = this.sampleRgb(
          screen.x + ox * halfW,
          screen.y + oy * halfH,
          viewportW,
          viewportH
        );
        avg = avg.map((v, i) => v + rgb[i] / samplePoints.length);
      }
      if (this.tainted) avg = [18, 20, 36];

      const hsl = rgbToHsl(...avg);
      const accentHex = PALETTE[node.accentIndex % PALETTE.length].hex;
      const accentHue = rgbToHsl(...hexToRgb(accentHex)).h;

      // 第一性原理优化：字体清晰 × 背景可见，并尊重每节点材质设置
      const optimized = optimizeSurface({
        backdropRgb: avg,
        hue: hsl.h,
        accentHue,
        accentHex,
        style: node.style,
        focused: node.focused,
      });

      const text = optimized.text ?? {
        hex: optimized.textOverride ?? '#202929',
        rgb: hexToRgb(optimized.textOverride ?? '#202929'),
        shadow: 'none',
        ratio: optimized.ratio ?? 14,
      };
      const alpha = optimized.alpha;
      const tint = optimized.tint;
      const effectiveRgb = avg.map((v, i) => v * (1 - alpha) + tint.rgb[i] * alpha);

      // 元信息用同色相、略向底色靠拢的明度，保持整体色调统一
      const textRgb = hexToRgb(text.hex);
      const metaHsl = rgbToHsl(...textRgb);
      const preferDark = relativeLuminance(...textRgb) < 0.5;
      const metaLightness = preferDark
        ? Math.min(0.75, metaHsl.l + 0.18)
        : Math.max(0.25, metaHsl.l - 0.18);
      const metaRgb = hslToRgb(metaHsl.h, metaHsl.s * 0.8, metaLightness);

      this.nodeView.setContrast(node.id, {
        textColor: text.hex,
        textShadow: text.shadow,
        tintRgb: tint.rgb.join(', '),
        tintAlpha: alpha.toFixed(3),
        metaColor: `rgb(${metaRgb.join(', ')})`,
        contrastRatio: text.ratio,
        strategy: optimized.strategy ?? text.strategy,
      });
    }
  }
}
