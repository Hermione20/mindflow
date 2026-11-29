/**
 * linkLayer.js — SVG 发光连接线
 *
 * 每条连线由 4 层叠加：模糊辉光 / 基础线 / 流动虚线 / 行进光点。
 * 路径使用三次贝塞尔曲线，控制点沿垂线轻微偏移，形成有机弧度。
 */

import { PALETTE } from '../config.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

export class LinkLayer {
  constructor(map, svg, fxLayer) {
    this.map = map;
    this.svg = svg;
    this.fxLayer = fxLayer;
    /** @type {Map<string, object>} key = `${parentId}->${childId}` */
    this.links = new Map();
  }

  /** 创建一条连线的 SVG 结构 */
  create(key, parent, child) {
    const group = document.createElementNS(SVG_NS, 'g');
    group.setAttribute('class', 'link');
    const color = PALETTE[child.accentIndex % PALETTE.length];
    group.style.setProperty('--link-rgb', color.rgb);

    const glow = document.createElementNS(SVG_NS, 'path');
    glow.setAttribute('class', 'link__glow');
    const base = document.createElementNS(SVG_NS, 'path');
    base.setAttribute('class', 'link__base');
    const flow = document.createElementNS(SVG_NS, 'path');
    flow.setAttribute('class', 'link__flow');
    const pulse = document.createElementNS(SVG_NS, 'circle');
    pulse.setAttribute('class', 'link__pulse');
    pulse.setAttribute('r', '3.2');

    group.append(glow, base, flow, pulse);
    this.svg.appendChild(group);

    this.links.set(key, {
      group,
      paths: [glow, base, flow],
      pulse,
      parentId: parent.id,
      childId: child.id,
      phase: Math.random(),
    });
  }

  destroy(key) {
    const link = this.links.get(key);
    if (!link) return;
    link.group.remove();
    this.links.delete(key);
  }

  /** 对齐模型：新增 / 删除连线 */
  sync() {
    const valid = new Set();
    for (const child of this.map.nodes.values()) {
      if (!child.parentId) continue;
      const parent = this.map.getNode(child.parentId);
      if (!parent) continue;

      const key = `${parent.id}->${child.id}`;
      valid.add(key);
      if (!this.links.has(key)) this.create(key, parent, child);
    }
    for (const key of [...this.links.keys()]) {
      if (!valid.has(key)) this.destroy(key);
    }
    // 子树被收起时，连线一起淡出（几何仍在更新，只是不可见）
    for (const link of this.links.values()) {
      link.group.classList.toggle('is-hidden', !this.map.isVisible(link.childId));
    }
  }

  /** 每帧更新曲线路径与行进光点 */
  render(camera, now, width, height) {
    this.svg.style.transform =
      `translate(${width / 2 + camera.x}px, ${height / 2 + camera.y}px) scale(${camera.zoom})`;

    for (const link of this.links.values()) {
      if (!this.map.isVisible(link.childId)) continue;
      const parent = this.map.getNode(link.parentId);
      const child = this.map.getNode(link.childId);
      if (!parent || !child) continue;

      const px = parent.x;
      const py = parent.y;
      const cx = child.x;
      const cy = child.y;
      const dx = cx - px;
      const dy = cy - py;
      const len = Math.hypot(dx, dy) || 1;

      // 垂直于连线的单位向量 → 制造柔和弧度
      const nx = -dy / len;
      const ny = dx / len;
      const bend = Math.min(len * 0.16, 42);
      const c1x = px + dx * 0.32 + nx * bend;
      const c1y = py + dy * 0.32 + ny * bend;
      const c2x = px + dx * 0.68 + nx * bend;
      const c2y = py + dy * 0.68 + ny * bend;

      const d = `M ${px.toFixed(1)} ${py.toFixed(1)} C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${cx.toFixed(1)} ${cy.toFixed(1)}`;
      for (const path of link.paths) path.setAttribute('d', d);

      // 用解析贝塞尔直接求点，避免每帧 getTotalLength/getPointAtLength 触发 SVG 布局测量
      const t = (now * 0.00022 + link.phase) % 1;
      const mt = 1 - t;
      const a = mt * mt * mt;
      const b = 3 * mt * mt * t;
      const c = 3 * mt * t * t;
      const d2 = t * t * t;
      const pointX = a * px + b * c1x + c * c2x + d2 * cx;
      const pointY = a * py + b * c1y + c * c2y + d2 * cy;
      link.pulse.setAttribute('cx', pointX.toFixed(1));
      link.pulse.setAttribute('cy', pointY.toFixed(1));
      link.pulse.setAttribute('opacity', (Math.sin(t * Math.PI) * 0.85 + 0.15).toFixed(2));
    }
  }
}
