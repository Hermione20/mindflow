/**
 * config.js — 全局可调参数
 * 想改变“手感”和配色，优先改这里。
 */

/** 默认背景：冰川湖（本地 WebP，首屏预加载后淡入） */
export const DEFAULT_BACKGROUND = {
  src: '/bg/glacier.webp',
  opacity: 0.55,
};

/** 分支配色：hex 用于渐变 / 文字，rgb 用于 rgba() 透明度组合 */
export const PALETTE = [
  { name: 'violet', hex: '#7C5CFF', rgb: '124, 92, 255' },
  { name: 'cyan',   hex: '#22D3EE', rgb: '34, 211, 238' },
  { name: 'pink',   hex: '#F472B6', rgb: '244, 114, 182' },
  { name: 'mint',   hex: '#34D399', rgb: '52, 211, 153' },
  { name: 'amber',  hex: '#FBBF24', rgb: '251, 191, 36' },
];

/**
 * 节点材质样式 — 参数对齐 StyleKit Liquid Glass
 * appearance: clear(清透) / frost(柔雾) / tinted(着色) / solid(实体)
 * light / refraction / depth / dispersion / frost / spread 均为 0–100
 */
export const DEFAULT_NODE_STYLE = {
  appearance: 'clear',
  radius: 24,
  light: 65,
  refraction: 60,
  depth: 50,
  dispersion: 8,
  frost: 0,           // 默认不模糊，节点内背景保持原始清晰度
  spread: 45,
  tintStrength: 1,   // 着色浓度倍率（算法结果的缩放）
  textMode: 'white', // white / auto / light / dark / accent
};

/** 四种表面质感预设，对应 StyleKit showcase 的四种 finish */
export const STYLE_PRESETS = {
  clear: {
    label: '清透玻璃',
    style: { appearance: 'clear', radius: 24, light: 65, refraction: 62, depth: 40, dispersion: 0, frost: 0, spread: 52, tintStrength: 0.7, textMode: 'white' },
  },
  frost: {
    label: '柔雾玻璃',
    style: { appearance: 'frost', radius: 24, light: 60, refraction: 30, depth: 45, dispersion: 0, frost: 14, spread: 55, tintStrength: 1.2, textMode: 'white' },
  },
  dispersion: {
    label: '色散边缘',
    style: { appearance: 'clear', radius: 28, light: 72, refraction: 62, depth: 55, dispersion: 45, frost: 0, spread: 48, tintStrength: 0.7, textMode: 'white' },
  },
  capsule: {
    label: '柔性胶囊',
    style: { appearance: 'tinted', radius: 999, light: 58, refraction: 45, depth: 50, dispersion: 0, frost: 6, spread: 50, tintStrength: 1.3, textMode: 'white' },
  },
  solid: {
    label: '实体阅读',
    style: { appearance: 'solid', radius: 22, light: 30, refraction: 0, depth: 0, dispersion: 0, frost: 0, spread: 0, tintStrength: 1, textMode: 'dark' },
  },
};

/** 弹簧物理参数：提高 stiffness 更“紧”，降低 damping 更“弹” */
export const PHYSICS = {
  stiffness: 150,
  damping: 14,
  floatAmplitude: 3.0,   // 静止时的上下漂浮幅度（px）
  floatSpeed: 0.0011,    // 漂浮速度
  maxStep: 0.032,        // 单帧最大步长，防止切标签页后爆炸
};

/** 相机参数 */
export const CAMERA = {
  minZoom: 0.32,
  maxZoom: 2.8,
  zoomStep: 1.12,
  stiffness: 130,
  damping: 19,
};

/** 初始演示脑图 */
export const SEED_DATA = {
  root: '核心灵感',
  branches: [
    {
      text: '视觉冲击',
      children: ['液态玻璃', '光晕折射', '动态渐变'],
    },
    {
      text: '思维链接',
      children: ['自由发散', '弹性关联', '灵感涟漪'],
    },
    {
      text: '交互律动',
      children: ['弹簧拖拽', '弹性回弹', '粒子爆发'],
    },
    {
      text: '产品创新',
      children: ['场景记忆', '情绪共振', '差异定位'],
    },
    {
      text: '未来延展',
      children: ['多人共创', 'AI 联想', '空间叙事'],
    },
  ],
};
