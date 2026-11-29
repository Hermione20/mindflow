/**
 * nodeView.js — 节点 DOM 的创建、同步与逐帧渲染
 *
 * 分层策略：
 *   外层 .node           → JS 每帧写 transform（世界坐标），无 CSS 过渡
 *   内层 .node__body     → CSS 负责悬停 / 选中的弹性缩放
 *   #node-layer          → 相机 transform（平移 + 缩放），每帧只写一次
 */

import { PALETTE } from '../config.js';
import { floatOffset } from '../core/physics.js';

const DEPTH_TAG = ['CORE', 'BRANCH', 'IDEA', 'SPARK'];
/** 深潜推演的步骤序号：写在节点 meta 位上，替掉默认的层级标签 */
const CIRCLED = ['①', '②', '③', '④', '⑤', '⑥', '⑦'];

export class NodeView {
  constructor(map, layer) {
    this.map = map;
    this.layer = layer;
    /** @type {Map<string, {root: HTMLElement, body: HTMLElement, label: HTMLElement, meta: HTMLElement, badge: HTMLElement}>} */
    this.elements = new Map();
    this.selectedId = null;
    /** 多选集合：框选会一次点亮多个节点，selectedId 只是其中的「主角」 */
    this.selection = new Set();
    /** 深潜聚焦：{ focusId, keep:Set } —— 不在 keep 里的节点会被压暗 */
    this.diveFocus = null;
  }

  /** 为一个模型节点创建 DOM */
  create(node) {
    const root = document.createElement('div');
    const depthClass = node.depth === 0 ? 'root' : `d${Math.min(node.depth, 3)}`;
    root.className = `node node--${depthClass} is-birth`;
    root.dataset.id = node.id;

    const color = PALETTE[node.accentIndex % PALETTE.length];
    root.style.setProperty('--node-rgb', color.rgb);
    root.style.setProperty('--node-accent', color.hex);

    root.innerHTML = `
      <div class="node__body">
        <div class="node__blob"></div>
        <div class="node__halo"></div>
        <div class="node__surface">
          <div class="node__refraction"></div>
          <div class="node__specular"></div>
          <div class="node__label"></div>
          <div class="node__meta">${DEPTH_TAG[Math.min(node.depth, 3)]}</div>
        </div>
        <div class="node__rim"></div>
        <i class="node__pick" aria-hidden="true"></i>
        <div class="node__resize" title="拖拽调整该节点大小">◢</div>
      </div>
    `;

    const body = root.querySelector('.node__body');
    const label = root.querySelector('.node__label');
    const meta = root.querySelector('.node__meta');
    const resizeHandle = root.querySelector('.node__resize');
    root.style.setProperty('--node-local', node.size ?? 1);
    label.textContent = node.text;

    // 镜面高光跟随鼠标：写入 CSS 变量，由 CSS 渐变消费
    body.addEventListener('pointermove', (event) => {
      const rect = body.getBoundingClientRect();
      const mx = ((event.clientX - rect.left) / rect.width) * 100;
      const my = ((event.clientY - rect.top) / rect.height) * 100;
      body.style.setProperty('--mx', `${mx.toFixed(1)}%`);
      body.style.setProperty('--my', `${my.toFixed(1)}%`);
    });

    // 诞生动画结束后移除标记，避免影响后续悬停缩放
    root.addEventListener('animationend', (event) => {
      if (event.animationName === 'node-birth') root.classList.remove('is-birth');
    });

    this.layer.appendChild(root);
    // 基准尺寸只在创建时读取一次，避免对比度采样每帧触发强制布局
    const baseW = body.offsetWidth || 120;
    const baseH = body.offsetHeight || 54;
    this.elements.set(node.id, { root, body, label, meta, resizeHandle, badge: null, baseW, baseH });
    this.applyStyle(node);

    // 首次渲染位置，避免从 (0,0) 闪一下
    root.style.transform = `translate3d(${node.x}px, ${node.y}px, 0)`;
    return root;
  }

  /** 带退场动画销毁 */
  destroy(id) {
    const entry = this.elements.get(id);
    if (!entry) return;
    entry.root.classList.add('is-death');
    this.elements.delete(id);
    setTimeout(() => entry.root.remove(), 360);
  }

  /** 对齐模型与 DOM：新增 / 删除 / 文本与角标更新 */
  sync() {
    for (const node of this.map.nodes.values()) {
      let entry = this.elements.get(node.id);
      if (!entry) {
        this.create(node);
        entry = this.elements.get(node.id);
      }
      if (entry.label.textContent !== node.text && document.activeElement !== entry.label) {
        entry.label.textContent = node.text;
      }
      entry.root.style.setProperty('--node-local', node.size ?? 1);
      this.applyStyle(node);

      // 可见性：任一祖先被收起时整棵子树淡出（多级收起）
      entry.root.classList.toggle('is-hidden', !this.map.isVisible(node.id));
      entry.root.classList.toggle('has-collapsed', !!node.collapsed);

      // 深潜推演长出的节点：用 ①②③ 序号替掉 IDEA / SPARK 之类的层级标签
      const dive = node.dive;
      entry.root.classList.toggle('is-dive', !!dive);
      if (dive) {
        entry.root.dataset.diveStep = String(dive.step);
        const text = `${CIRCLED[dive.step - 1] ?? ''} ${dive.label ?? ''}`.trim();
        if (entry.meta.textContent !== text) entry.meta.textContent = text;
      } else {
        delete entry.root.dataset.diveStep;
        const tag = DEPTH_TAG[Math.min(node.depth, 3)];
        if (entry.meta.textContent !== tag) entry.meta.textContent = tag;
      }

      const children = this.map.getChildren(node.id);
      let badge = entry.badge;
      if (children.length > 0) {
        if (!badge) {
          badge = document.createElement('span');
          badge.className = 'node__badge';
          badge.dataset.role = 'collapse';
          badge.title = '收起 / 展开该分支';
          badge.innerHTML = '<i class="node__badge-caret"></i><span class="node__badge-count"></span>';
          entry.body.appendChild(badge);
          entry.badge = badge;
        }
        // 收起时显示被折叠的后代总数，展开时显示直接子节点数
        const count = node.collapsed ? this.map.getDescendants(node.id).length : children.length;
        badge.querySelector('.node__badge-count').textContent = count;
        badge.classList.toggle('is-collapsed', !!node.collapsed);
        badge.setAttribute('aria-expanded', String(!node.collapsed));
      } else if (badge) {
        badge.remove();
        entry.badge = null;
      }
    }

    for (const id of [...this.elements.keys()]) {
      if (!this.map.getNode(id)) this.destroy(id);
    }
    this.setSelection(this.selection, this.selectedId);
    this.applyDiveFocus();
  }

  /* ----------------------------------------------------------
     深潜聚焦：只让「正在理解的那一小块」保持明亮
     ---------------------------------------------------------- */
  setDiveFocus(focus) {
    this.diveFocus = focus;
    this.applyDiveFocus();
  }

  applyDiveFocus() {
    const focus = this.diveFocus;
    for (const [id, entry] of this.elements) {
      if (!focus) {
        entry.root.classList.remove('is-dive-dim', 'is-dive-focus', 'is-dive-ref');
        continue;
      }
      const keep = focus.keep.has(id);
      const node = this.map.getNode(id);
      entry.root.classList.toggle('is-dive-dim', !keep);
      entry.root.classList.toggle('is-dive-focus', id === focus.focusId);
      // 保留下来的「原有叶子」退到 6 成，让推演长出的节点成为主角
      entry.root.classList.toggle('is-dive-ref', keep && id !== focus.focusId && !node?.dive);
    }
  }

  /** 依据背景亮度写入自适应着色与文字颜色（由 ContrastGuard 调用） */
  setContrast(id, { textColor, textShadow, tintRgb, tintAlpha, metaColor, contrastRatio, strategy }) {
    const entry = this.elements.get(id);
    if (!entry) return;
    const root = entry.root;
    root.style.setProperty('--node-text-color', textColor);
    root.style.setProperty('--node-text-shadow', textShadow);
    root.style.setProperty('--node-tint-rgb', tintRgb);
    root.style.setProperty('--node-tint-alpha', tintAlpha);
    root.style.setProperty('--node-meta-color', metaColor);
    root.dataset.ratio = contrastRatio?.toFixed(2) ?? '';
    root.dataset.strategy = strategy ?? '';
  }

  /** 单击聚焦态：透明度变化持续保留，直到再次单击 */
  setFocused(id, focused) {
    const entry = this.elements.get(id);
    if (!entry) return;
    entry.root.classList.toggle('is-focused', focused);
  }

  /** 将节点材质参数写入 CSS 变量（StyleKit Liquid Glass 参数体系） */
  applyStyle(node) {
    const entry = this.elements.get(node.id);
    if (!entry) return;
    const root = entry.root;
    const s = node.style;
    if (!s) return;

    root.dataset.appearance = s.appearance ?? 'clear';
    root.dataset.dispersion = (s.dispersion ?? 0) >= 20 ? 'high' : 'low';
    root.style.setProperty('--node-radius', s.radius >= 900 ? '999px' : `${s.radius}px`);
    root.style.setProperty('--node-light', String(s.light / 100));
    root.style.setProperty('--node-refraction', String(s.refraction / 100));
    root.style.setProperty('--node-depth', String(s.depth / 100));
    root.style.setProperty('--node-dispersion', String(s.dispersion / 100));
    root.style.setProperty('--node-frost', `${(s.frost / 100) * 22}px`);
    root.style.setProperty('--node-spread', String(s.spread / 100));
    root.style.setProperty('--node-tint-strength', String(s.tintStrength ?? 1));
  }

  /** 当前节点的总尺寸因子（全局 × 单节点），供背景采样换算实际像素尺寸 */
  getSizeFactor(id) {
    const entry = this.elements.get(id);
    const local = Number(entry?.root.style.getPropertyValue('--node-local')) || 1;
    const global = Number(this.layer.style.getPropertyValue('--node-scale')) || 1;
    return local * global;
  }

  /** 实时更新单个节点的缩放（拖拽手柄时每帧调用，不走 sync 以免重建 DOM） */
  setNodeSize(id, size) {
    const entry = this.elements.get(id);
    if (!entry) return;
    entry.root.style.setProperty('--node-local', size);
  }

  /**
   * 设置选中态：ids 可以是一个、也可以是框选出来的一整片。
   * primary 是「主角」—— 样式面板、添加子节点都作用于它，视觉上给它加一层更实的环。
   */
  setSelection(ids, primary = null) {
    const set = ids instanceof Set ? ids : new Set(ids ?? []);
    this.selection = set;
    this.selectedId = primary ?? null;
    for (const [nodeId, entry] of this.elements) {
      const on = set.has(nodeId);
      entry.root.classList.toggle('is-selected', on);
      entry.root.classList.toggle('is-primary', on && nodeId === this.selectedId);
      // 多选时不再逐个放大，缩放在一片节点上会显得浮动不安
      entry.root.classList.toggle('is-multi-selected', on && set.size > 1);
    }
  }

  /** 单选兼容旧调用 */
  setSelected(id) {
    this.setSelection(id ? new Set([id]) : new Set(), id);
  }

  /** 将节点文字切换为可编辑状态 */
  setEditing(id, on) {
    const entry = this.elements.get(id);
    if (!entry) return;
    entry.label.contentEditable = on ? 'true' : 'false';
    if (on) {
      entry.label.focus();
      // 选中全部文字，输入即替换
      const range = document.createRange();
      range.selectNodeContents(entry.label);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    }
  }

  /** 每帧渲染：相机 transform + 各节点世界坐标 + 漂浮偏移 */
  render(camera, now, width, height) {
    this.layer.style.transform =
      `translate(${width / 2 + camera.x}px, ${height / 2 + camera.y}px) scale(${camera.zoom})`;

    for (const node of this.map.nodes.values()) {
      const entry = this.elements.get(node.id);
      if (!entry) continue;
      const fy = floatOffset(node, now);
      entry.root.style.transform =
        `translate3d(${node.x.toFixed(2)}px, ${(node.y + fy).toFixed(2)}px, 0)`;
    }
  }

  /** 获取节点 DOM，用于涟漪定位等特效 */
  getElement(id) {
    return this.elements.get(id)?.root ?? null;
  }
}
