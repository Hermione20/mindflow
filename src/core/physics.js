/**
 * physics.js — 弹簧物理与相机
 *
 * 核心公式（每个轴独立）：
 *   acceleration = (target - value) * stiffness - velocity * damping
 *   velocity += acceleration * dt
 *   value += velocity * dt
 *
 * 低 damping / 高 stiffness 会得到“弹一下再停住”的手感。
 */

import { PHYSICS, CAMERA } from '../config.js';

/** 推进单个节点的一帧物理 */
export function stepNode(node, dt) {
  const k = PHYSICS.stiffness;
  const d = PHYSICS.damping;

  const ax = (node.tx - node.x) * k - node.vx * d;
  const ay = (node.ty - node.y) * k - node.vy * d;

  node.vx += ax * dt;
  node.vy += ay * dt;
  node.x += node.vx * dt;
  node.y += node.vy * dt;
}

/** 静止时的轻微漂浮偏移（不写入物理状态，只用于渲染） */
export function floatOffset(node, now) {
  return Math.sin(now * PHYSICS.floatSpeed + node.phase) * PHYSICS.floatAmplitude;
}

/** 判断节点是否基本静止，可用于性能优化 */
export function isSettled(node) {
  return (
    Math.abs(node.tx - node.x) < 0.2 &&
    Math.abs(node.ty - node.y) < 0.2 &&
    Math.abs(node.vx) < 0.5 &&
    Math.abs(node.vy) < 0.5
  );
}

export class Camera {
  constructor() {
    this.x = 0;
    this.y = 0;
    this.zoom = 1;
    this.tx = 0;
    this.ty = 0;
    this.tzoom = 1;
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
  }

  /** 每帧向目标值弹性逼近 */
  step(dt) {
    const k = CAMERA.stiffness;
    const d = CAMERA.damping;

    this.vx += ((this.tx - this.x) * k - this.vx * d) * dt;
    this.vy += ((this.ty - this.y) * k - this.vy * d) * dt;
    this.vz += ((this.tzoom - this.zoom) * k - this.vz * d) * dt;

    this.x += this.vx * dt;
    this.y += this.vy * dt;
    this.zoom += this.vz * dt;
  }

  /** 世界坐标 → 屏幕坐标 */
  toScreen(wx, wy, width, height) {
    return {
      x: width / 2 + this.x + wx * this.zoom,
      y: height / 2 + this.y + wy * this.zoom,
    };
  }

  /** 屏幕坐标 → 世界坐标 */
  toWorld(sx, sy, width, height) {
    return {
      x: (sx - width / 2 - this.x) / this.zoom,
      y: (sy - height / 2 - this.y) / this.zoom,
    };
  }

  /** 以屏幕上某点为锚点缩放（缩放时该点下的内容保持不动） */
  zoomAt(sx, sy, factor, width, height) {
    const anchor = this.toWorld(sx, sy, width, height);
    const next = Math.min(CAMERA.maxZoom, Math.max(CAMERA.minZoom, this.tzoom * factor));
    this.tzoom = next;
    this.tx = sx - width / 2 - anchor.x * next;
    this.ty = sy - height / 2 - anchor.y * next;
  }

  /** 平移目标（由画布拖拽驱动） */
  panBy(dx, dy) {
    this.tx += dx;
    this.ty += dy;
  }

  /** 归位到中心 */
  reset() {
    this.tx = 0;
    this.ty = 0;
    this.tzoom = 1;
  }

  /** 立刻对齐目标，用于初始化 */
  snap() {
    this.x = this.tx;
    this.y = this.ty;
    this.zoom = this.tzoom;
    this.vx = this.vy = this.vz = 0;
  }
}
