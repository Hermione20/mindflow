/**
 * main.js — 应用入口与编排层
 *
 * 数据流：
 *   MindMap (模型)  →  NodeView / LinkLayer (视图)  →  每帧 render
 *   Interactions (交互) → App 方法 → 修改模型 → sync → 特效
 */

import './styles/theme.css';
import './styles/glass.css';
import './styles/motion.css';

import { MindMap } from './core/mindmap.js';
import { Camera, stepNode } from './core/physics.js';
import { PHYSICS, PALETTE } from './config.js';
import { NodeView } from './ui/nodeView.js';
import { LinkLayer } from './ui/linkLayer.js';
import { Effects } from './ui/effects.js';
import { Interactions } from './ui/interactions.js';

class App {
  constructor() {
    this.map = MindMap.seed();
    this.camera = new Camera();
    this.camera.snap();

    this.stage = document.getElementById('stage');
    const nodeLayer = document.getElementById('node-layer');
    const linkSvg = document.getElementById('link-layer');

    this.nodeView = new NodeView(this.map, nodeLayer);
    this.effects = new Effects(nodeLayer);
    this.linkLayer = new LinkLayer(this.map, linkSvg);

    this.interactions = new Interactions({
      map: this.map,
      camera: this.camera,
      nodeView: this.nodeView,
      stage: this.stage,
      app: this,
    });

    this.selectedId = null;
    this.sync();
    this.select(this.map.rootId);
    this.bindToolbar();

    this.lastTime = performance.now();
    requestAnimationFrame(this.loop);
  }

  /** 模型变化后统一同步视图 */
  sync() {
    this.nodeView.sync();
    this.linkLayer.sync();
    for (const node of this.map.nodes.values()) {
      this.interactions.bindNode(node);
    }
  }

  /* ----------------------------------------------------------
     App 动作（供按钮和快捷键调用）
     ---------------------------------------------------------- */
  select(id) {
    this.selectedId = id;
    this.nodeView.setSelected(id);
    if (!id) return;
    const node = this.map.getNode(id);
    if (!node) return;
    this.effects.ripple(node.x, node.y, PALETTE[node.accentIndex % PALETTE.length].rgb);
  }

  addChild(parentId) {
    const parent = parentId ? this.map.getNode(parentId) : this.map.getNode(this.map.rootId);
    if (!parent) return;
    const node = this.map.addNode(parent.id, '新想法');
    if (!node) return;

    this.sync();
    this.effects.burst(node.x, node.y, PALETTE[node.accentIndex % PALETTE.length].rgb, 14);
    this.select(node.id);

    // 立刻进入编辑，方便连续输入想法
    setTimeout(() => this.interactions.startEdit(node.id), 380);
  }

  deleteSelected() {
    const id = this.selectedId;
    if (!id || id === this.map.rootId) return;
    const node = this.map.getNode(id);
    if (!node) return;

    this.effects.burst(node.x, node.y, PALETTE[node.accentIndex % PALETTE.length].rgb, 18);
    this.map.removeNode(id);
    this.selectedId = null;
    this.sync();
  }

  relayout() {
    this.map.layout();
    this.select(null);
  }

  focus() {
    this.camera.reset();
  }

  exportJSON() {
    const data = JSON.stringify(this.map.toJSON(), null, 2);
    const blob = new Blob([data], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `mindflow-${new Date().toISOString().slice(0, 10)}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  /* ----------------------------------------------------------
     工具栏 / 帮助
     ---------------------------------------------------------- */
  bindToolbar() {
    const on = (id, handler) => document.getElementById(id)?.addEventListener('click', handler);

    on('btn-add', () => this.addChild(this.selectedId ?? this.map.rootId));
    on('btn-delete', () => this.deleteSelected());
    on('btn-layout', () => this.relayout());
    on('btn-focus', () => this.focus());
    on('btn-export', () => this.exportJSON());

    const overlay = document.getElementById('help-overlay');
    on('btn-help', () => { overlay.hidden = false; });
    on('btn-help-close', () => { overlay.hidden = true; });
    overlay?.addEventListener('click', (event) => {
      if (event.target === overlay) overlay.hidden = true;
    });
  }

  /* ----------------------------------------------------------
     主循环：物理 → 相机 → 渲染
     ---------------------------------------------------------- */
  loop = (now) => {
    const dt = Math.min((now - this.lastTime) / 1000, PHYSICS.maxStep);
    this.lastTime = now;

    for (const node of this.map.nodes.values()) stepNode(node, dt);
    this.camera.step(dt);

    const width = innerWidth;
    const height = innerHeight;
    this.nodeView.render(this.camera, now, width, height);
    this.linkLayer.render(this.camera, now, width, height);
    this.interactions.renderGlow();

    requestAnimationFrame(this.loop);
  };
}

new App();
