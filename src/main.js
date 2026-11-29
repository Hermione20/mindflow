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
import { BackgroundController } from './ui/background.js';
import { ContrastGuard } from './ui/contrast.js';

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

    // 背景控制器 + 对比度守卫：背景就绪后立刻让节点文字适配新背景
    this.contrast = new ContrastGuard({
      map: this.map,
      camera: this.camera,
      nodeView: this.nodeView,
    });
    this.background = new BackgroundController({
      layerA: document.getElementById('bg-layer-a'),
      layerB: document.getElementById('bg-layer-b'),
      statusEl: document.getElementById('bg-status'),
      onReady: (img, source) => {
        this.contrast.setBackgroundImage(img, source);
        this.contrast.update(innerWidth, innerHeight);
      },
    });

    this.interactions = new Interactions({
      map: this.map,
      camera: this.camera,
      nodeView: this.nodeView,
      stage: this.stage,
      app: this,
    });

    this.selectedId = null;
    this.linksVisible = true;
    this.pulsesVisible = true;
    this.nodeLayer = nodeLayer;
    this.linkSvg = linkSvg;

    this.sync();
    this.select(this.map.rootId);
    this.bindToolbar();
    this.bindSettings();

    this.lastTime = performance.now();
    this.lastContrastCheck = 0;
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

  /** 交互结束后立即刷新对比度（平时由主循环低频采样） */
  refreshContrast() {
    this.contrast.update(innerWidth, innerHeight);
    this.lastContrastCheck = performance.now();
  }

  /** 单击切换节点聚焦态：着色浓度变化持续保留，再次单击恢复 */
  toggleFocus(id) {
    const node = this.map.getNode(id);
    if (!node) return;
    node.focused = !node.focused;
    this.nodeView.setFocused(id, node.focused);
    this.contrast.update(innerWidth, innerHeight);
  }

  /** 连接线显示 / 隐藏（快捷键 H） */
  toggleLinks() {
    this.linksVisible = !this.linksVisible;
    this.applyLinkVisibility();
    const toggle = document.getElementById('set-links');
    const btn = document.getElementById('btn-toggle-links');
    if (toggle) toggle.checked = this.linksVisible;
    if (btn) btn.classList.toggle('is-active', this.linksVisible);
  }

  applyLinkVisibility() {
    this.linkSvg.classList.toggle('no-links', !this.linksVisible);
    this.linkSvg.classList.toggle('no-pulses', !this.pulsesVisible);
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
    on('btn-toggle-links', () => this.toggleLinks());
    on('btn-export', () => this.exportJSON());

    const overlay = document.getElementById('help-overlay');
    on('btn-help', () => { overlay.hidden = false; });
    on('btn-help-close', () => { overlay.hidden = true; });
    overlay?.addEventListener('click', (event) => {
      if (event.target === overlay) overlay.hidden = true;
    });
  }

  /** 外观设置：连线 / 节点大小 / 背景图 */
  bindSettings() {
    const panel = document.getElementById('settings-panel');
    const on = (id, event, handler) => document.getElementById(id)?.addEventListener(event, handler);

    on('btn-settings', 'click', () => {
      panel.hidden = !panel.hidden;
      document.getElementById('help-overlay').hidden = true;
    });
    on('btn-settings-close', 'click', () => { panel.hidden = true; });

    // 连接线
    on('set-links', 'change', (event) => {
      this.linksVisible = event.target.checked;
      this.applyLinkVisibility();
      document.getElementById('btn-toggle-links')?.classList.toggle('is-active', this.linksVisible);
    });
    on('set-pulses', 'change', (event) => {
      this.pulsesVisible = event.target.checked;
      this.applyLinkVisibility();
    });

    // 整体节点缩放
    on('set-size', 'input', (event) => {
      const scale = Number(event.target.value) / 100;
      this.nodeLayer.style.setProperty('--node-scale', scale);
      document.getElementById('set-size-value').textContent = `${event.target.value}%`;
    });

    // 背景图预设与自定义 URL（预加载完成后才切换，失败自动保留原背景）
    const bgOpacity = document.getElementById('set-bg-opacity');
    const applyBackground = (value) => {
      this.background.apply(value, Number(bgOpacity.value) / 100);
    };

    document.querySelectorAll('.bg-preset').forEach((button) => {
      button.addEventListener('click', () => {
        document.querySelectorAll('.bg-preset').forEach((b) => b.classList.remove('is-active'));
        button.classList.add('is-active');
        document.getElementById('set-bg-url').value = '';
        applyBackground(button.dataset.bg);
      });
    });

    on('set-bg-url', 'change', (event) => {
      const raw = event.target.value.trim();
      document.querySelectorAll('.bg-preset').forEach((b) => b.classList.remove('is-active'));
      applyBackground(raw);
    });

    on('set-bg-opacity', 'input', (event) => {
      document.getElementById('set-bg-opacity-value').textContent = `${event.target.value}%`;
      this.background.setOpacity(Number(event.target.value) / 100);
      this.contrast.update(innerWidth, innerHeight);
    });

    // 首次打开设置时静默预载本地图片，切换几乎瞬时
    let preloaded = false;
    on('btn-settings', 'click', () => {
      if (preloaded) return;
      preloaded = true;
      this.background.preload(
        [...document.querySelectorAll('.bg-preset')]
          .map((b) => b.dataset.bg)
          .filter(Boolean)
      );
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

    // 对比度采样约 5fps；拖拽 / 平移 / 缩放手柄期间暂停，避免与手势争抢主线程
    if (!document.body.classList.contains('is-interacting') && now - this.lastContrastCheck > 200) {
      this.lastContrastCheck = now;
      this.contrast.update(width, height);
    }

    requestAnimationFrame(this.loop);
  };
}

new App();
