/**
 * linkLayer.js — SVG 连接线层
 *
 * 三种线，各司其职：
 *   link       层级连线（父 → 子）       发光 + 流动虚线 + 行进光点
 *   assoc      跨分支联想线              细虚线 + 弥散弧，表示「这两件事互相牵引」
 *   trail      深潜推导轨迹              一串流动圆点，按作答顺序穿过你长出来的节点
 *
 * 路径使用三次贝塞尔曲线，控制点沿垂线偏移，形成有机弧度。
 */

import { PALETTE } from '../config.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** 穿过若干点的柔和折线（中点二次贝塞尔），用于推导轨迹 */
function smoothPath(points) {
  if (points.length < 2) return '';
  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 1; i < points.length - 1; i += 1) {
    const mid = {
      x: (points[i].x + points[i + 1].x) / 2,
      y: (points[i].y + points[i + 1].y) / 2,
    };
    d += ` Q ${points[i].x.toFixed(1)} ${points[i].y.toFixed(1)} ${mid.x.toFixed(1)} ${mid.y.toFixed(1)}`;
  }
  const last = points[points.length - 1];
  d += ` L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`;
  return d;
}

export class LinkLayer {
  constructor(map, svg, fxLayer) {
    this.map = map;
    this.svg = svg;
    this.fxLayer = fxLayer;
    /** @type {Map<string, object>} key = `${parentId}->${childId}` */
    this.links = new Map();
    /** @type {Map<string, object>} 跨分支联想线 */
    this.assoc = new Map();
    /** 推导轨迹：有序节点 id */
    this.trailIds = [];
    this.trailPath = null;
    /** 深潜聚焦：{ focusId, keep:Set } */
    this.diveFocus = null;
  }

  /* ----------------------------------------------------------
     层级连线
     ---------------------------------------------------------- */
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

  /* ----------------------------------------------------------
     跨分支联想线
     ---------------------------------------------------------- */
  createAssoc(key, item) {
    const group = document.createElementNS(SVG_NS, 'g');
    group.setAttribute('class', 'assoc');
    group.style.setProperty('--link-rgb', '236, 226, 208');

    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('class', 'assoc__path');
    const dot = document.createElementNS(SVG_NS, 'circle');
    dot.setAttribute('class', 'assoc__dot');
    dot.setAttribute('r', '2.6');
    const label = document.createElementNS(SVG_NS, 'text');
    label.setAttribute('class', 'assoc__label');
    label.textContent = item.label ?? '';

    group.append(path, dot, label);
    this.svg.appendChild(group);
    this.assoc.set(key, { group, path, dot, label, from: item.from, to: item.to });
  }

  destroyAssoc(key) {
    const entry = this.assoc.get(key);
    if (!entry) return;
    entry.group.remove();
    this.assoc.delete(key);
  }

  /** 重新计算一次联想线（模型变化时调用） */
  syncAssoc() {
    const valid = new Set();
    for (const item of this.map.associations) {
      const key = `${item.from}->${item.to}`;
      valid.add(key);
      const entry = this.assoc.get(key);
      if (!entry) this.createAssoc(key, item);
      else if (entry.label.textContent !== item.label) entry.label.textContent = item.label ?? '';
    }
    for (const key of [...this.assoc.keys()]) {
      if (!valid.has(key)) this.destroyAssoc(key);
    }
  }

  /* ----------------------------------------------------------
     推导轨迹
     ---------------------------------------------------------- */
  /** ids：从焦点节点开始，按第 ① ② ③… 步顺序 */
  setTrail(ids = []) {
    this.trailIds = [...ids];
    if (this.trailPath) {
      this.trailPath.remove();
      this.trailPath = null;
    }
    if (this.trailIds.length < 2) return;
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('class', 'dive-trail');
    this.svg.appendChild(path);
    this.trailPath = path;
  }

  /* ----------------------------------------------------------
     深潜压暗
     ---------------------------------------------------------- */
  setDiveFocus(focus) {
    this.diveFocus = focus;
    this.applyDiveFocus();
  }

  applyDiveFocus() {
    const focus = this.diveFocus;
    for (const link of this.links.values()) {
      // 只有两端都在「明亮集合」里，这条线才配亮着
      const keep = !!focus && focus.keep.has(link.childId) && focus.keep.has(link.parentId);
      link.group.classList.toggle('is-dive-dim', !!focus && !keep);
    }
    for (const entry of this.assoc.values()) {
      const dim = !!focus && !(focus.keep.has(entry.from) && focus.keep.has(entry.to));
      entry.group.classList.toggle('is-dive-dim', dim);
    }
  }

  /* ----------------------------------------------------------
     同步 / 渲染
     ---------------------------------------------------------- */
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

    this.syncAssoc();
    this.applyDiveFocus();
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

    this.renderAssoc(now);
    this.renderTrail(now);
  }

  renderAssoc(now) {
    for (const entry of this.assoc.values()) {
      const from = this.map.getNode(entry.from);
      const to = this.map.getNode(entry.to);
      if (!from || !to || !this.map.isVisible(from.id) || !this.map.isVisible(to.id)) {
        entry.group.classList.add('is-hidden');
        continue;
      }
      entry.group.classList.remove('is-hidden');

      const dx = to.x - from.x;
      const dy = to.y - from.y;
      const len = Math.hypot(dx, dy) || 1;
      // 联想线比层级线更「外扩」：像被两端的引力拉出的弧
      const nx = -dy / len;
      const ny = dx / len;
      const bend = Math.min(len * 0.3, 150);
      const c1x = from.x + dx * 0.25 + nx * bend;
      const c1y = from.y + dy * 0.25 + ny * bend;
      const c2x = from.x + dx * 0.75 + nx * bend;
      const c2y = from.y + dy * 0.75 + ny * bend;
      entry.path.setAttribute(
        'd',
        `M ${from.x.toFixed(1)} ${from.y.toFixed(1)} C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${to.x.toFixed(1)} ${to.y.toFixed(1)}`
      );

      // 中点：一条沿弧线往返的光点，暗示「关系是双向的」
      const t = 0.5 + Math.sin(now * 0.0006) * 0.28;
      const mt = 1 - t;
      const a = mt * mt * mt;
      const b = 3 * mt * mt * t;
      const c = 3 * mt * t * t;
      const d = t * t * t;
      entry.dot.setAttribute('cx', (a * from.x + b * c1x + c * c2x + d * to.x).toFixed(1));
      entry.dot.setAttribute('cy', (a * from.y + b * c1y + c * c2y + d * to.y).toFixed(1));

      // 标签贴着弧线中段（t=0.5 处的法向偏移正好是 0.75×bend），稍微再让开一点
      entry.label.setAttribute('x', ((from.x + to.x) / 2 + nx * bend * 0.82).toFixed(1));
      entry.label.setAttribute('y', ((from.y + to.y) / 2 + ny * bend * 0.82).toFixed(1));
    }
  }

  renderTrail() {
    if (!this.trailPath) return;
    const points = this.trailIds
      .map((id) => this.map.getNode(id))
      .filter((node) => node && this.map.isVisible(node.id))
      .map((node) => ({ x: node.x, y: node.y - 2 }));
    // 轨迹起点也带上焦点节点，视觉上像「从主题一路淌下来」
    if (points.length < 2) {
      this.trailPath.setAttribute('d', '');
      return;
    }
    this.trailPath.setAttribute('d', smoothPath(points));
  }
}
