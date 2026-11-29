/**
 * config.js — 全局可调参数
 * 想改变“手感”和配色，优先改这里。
 */

/** 分支配色：hex 用于渐变 / 文字，rgb 用于 rgba() 透明度组合 */
export const PALETTE = [
  { name: 'violet', hex: '#7C5CFF', rgb: '124, 92, 255' },
  { name: 'cyan',   hex: '#22D3EE', rgb: '34, 211, 238' },
  { name: 'pink',   hex: '#F472B6', rgb: '244, 114, 182' },
  { name: 'mint',   hex: '#34D399', rgb: '52, 211, 153' },
  { name: 'amber',  hex: '#FBBF24', rgb: '251, 191, 36' },
];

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
