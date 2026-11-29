/**
 * main.js — 应用入口与编排层
 *
 * 数据流：
 *   MindMap (模型)  →  NodeView / LinkLayer (视图)  →  每帧 render
 *   Interactions (交互) → App 方法 → 修改模型 → sync → 特效
 */

import './styles/theme.css';
import './styles/glass.css';
import './styles/dive.css';
import './styles/motion.css';

import { MindMap } from './core/mindmap.js';
import { STYLE_PRESETS } from './config.js';
import { Camera, stepNode } from './core/physics.js';
import { PHYSICS, PALETTE, DEFAULT_BACKGROUND, DEMOS, DEFAULT_DEMO } from './config.js';
import { NodeView } from './ui/nodeView.js';
import { LinkLayer } from './ui/linkLayer.js';
import { Effects } from './ui/effects.js';
import { Interactions } from './ui/interactions.js';
import { BackgroundController } from './ui/background.js';
import { ContrastGuard } from './ui/contrast.js';
import { DivePanel } from './ui/dive.js';
import { SelectionBar } from './ui/selection.js';

class App {
  constructor() {
    // 示例地图：?demo=inspiration 可切回最初的灵感脑图
    const requestedDemo = new URLSearchParams(location.search).get('demo');
    this.demoId = DEMOS[requestedDemo] ? requestedDemo : DEFAULT_DEMO;
    this.map = MindMap.seed(DEMOS[this.demoId].data);

    this.camera = new Camera();
    // 激素地图有 28 个节点，开场自动收一档，保证一屏看全
    if (this.map.nodes.size > 24) {
      this.camera.tzoom = 0.7;
      this.camera.ty = -10;
    }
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

    // 默认背景：冰川湖。预加载完成后淡入，并触发一次对比度自适应
    this.background.apply(DEFAULT_BACKGROUND.src, DEFAULT_BACKGROUND.opacity);

    this.interactions = new Interactions({
      map: this.map,
      camera: this.camera,
      nodeView: this.nodeView,
      stage: this.stage,
      app: this,
    });

    this.selectedId = null;
    /** 多选集合：框选 / Ctrl+A / Shift 点击都会往这里加 */
    this.selection = new Set();
    /** 框选模式（工具栏开关）：开着时空白处拖动即框选，而不是平移 */
    this.marqueeMode = false;
    this.linksVisible = true;
    this.pulsesVisible = true;
    this.nodeLayer = nodeLayer;
    this.linkSvg = linkSvg;

    this.sync();
    this.select(this.map.rootId);
    this.bindToolbar();
    this.bindSettings();
    this.bindNodeStyle();
    this.syncCollapseButtons();

    // 深潜推演模式：引导式理解，需要在 sync 之后才能取到节点尺寸
    this.dive = new DivePanel(this);
    // 多选工具条：选中 2 个以上节点时浮出
    this.selectionBar = new SelectionBar(this);

    this.lastTime = performance.now();
    this.lastContrastCheck = 0;
    requestAnimationFrame(this.loop);

    // 调试与自动化测试的入口（demo 项目，暴露实例比翻闭包方便）
    window.mindflow = this;
  }

  /** 模型变化后统一同步视图 */
  sync() {
    this.nodeView.sync();
    this.linkLayer.sync();
    for (const node of this.map.nodes.values()) {
      this.interactions.bindNode(node);
    }
    // 加了 / 删了节点，图的层数就变了：层级按钮得跟着重新算
    this.renderLevelPresets();
  }

  /* ----------------------------------------------------------
     App 动作（供按钮和快捷键调用）
     ---------------------------------------------------------- */
  select(id, options = {}) {
    if (!id) return this.setSelection([], null);
    this.setSelection([id], id, options);
  }

  /** 把某个节点加进 / 移出选区（Shift + 单击） */
  toggleInSelection(id) {
    const next = new Set(this.selection);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    const list = [...next];
    this.setSelection(next, next.has(id) ? id : list[list.length - 1] ?? null);
  }

  isSelected(id) {
    return this.selection.has(id);
  }

  get selectedIds() {
    return [...this.selection];
  }

  /**
   * 选区是唯一真源，selectedId 只是其中的「主角」。
   * silent 用于框选过程中的实时预览：不弹涟漪、不重建样式面板，只改视觉。
   */
  setSelection(ids, primary = null, { silent = false } = {}) {
    const list = [...(ids ?? [])].filter((id) => this.map.getNode(id));
    this.selection = new Set(list);
    this.selectedId = primary && this.selection.has(primary) ? primary : list[0] ?? null;
    this.nodeView.setSelection(this.selection, this.selectedId);
    if (silent) return;

    this.syncNodeStylePanel();
    this.selectionBar?.update();
    if (!this.selectedId) return;
    const node = this.map.getNode(this.selectedId);
    if (!node) return;
    this.effects.ripple(node.x, node.y, PALETTE[node.accentIndex % PALETTE.length].rgb);
    // 深潜开场时，点图上任意一个节点就等于「选它作入口」
    if (this.dive?.active && this.dive.session.phase === 'intro') this.dive.begin(this.selectedId);
  }

  /** Ctrl / Cmd + A：选中当前可见的所有节点 */
  selectAll() {
    const ids = [...this.map.nodes.values()]
      .filter((n) => this.map.isVisible(n.id))
      .map((n) => n.id);
    if (!ids.length) return;
    const primary = this.selection.has(this.selectedId) ? this.selectedId : ids[0];
    this.setSelection(ids, primary);
  }

  /** 框选模式开关：工具栏按钮与 Esc 都走这里 */
  setMarqueeMode(on) {
    this.marqueeMode = !!on;
    document.body.classList.toggle('is-marquee-mode', this.marqueeMode);
    document.getElementById('btn-marquee')?.classList.toggle('is-active', this.marqueeMode);
  }

  /** 选区一起收起 / 展开 */
  setSelectionCollapsed(collapsed) {
    const targets = this.selectedIds.filter(
      (id) => this.map.getNode(id) && this.map.getChildren(id).length > 0
    );
    if (!targets.length) return;
    for (const id of targets) this.map.setCollapsed(id, collapsed);
    this.afterCollapseChange();
    this.fitView();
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
    const ids = this.selectedIds.filter((id) => id !== this.map.rootId && this.map.getNode(id));
    if (!ids.length) return;

    // 从最深的往下删：先删父节点的话，子节点会连同一起消失，再删就找不到对象了
    ids.sort((a, b) => (this.map.getNode(b)?.depth ?? 0) - (this.map.getNode(a)?.depth ?? 0));
    for (const id of ids) {
      const node = this.map.getNode(id);
      if (!node) continue;
      this.effects.burst(node.x, node.y, PALETTE[node.accentIndex % PALETTE.length].rgb, 18);
      this.map.removeNode(id);
    }
    this.setSelection([], null);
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

  /* ----------------------------------------------------------
     多级收起 / 展开
     ---------------------------------------------------------- */
  /** 收起或展开某节点的整棵子树（连带所有层级的后代） */
  toggleCollapse(id) {
    const node = this.map.getNode(id);
    if (!node || this.map.getChildren(id).length === 0) return;
    if (!this.map.toggleCollapsed(id)) return;
    this.afterCollapseChange();
    this.effects.ripple(node.x, node.y, PALETTE[node.accentIndex % PALETTE.length].rgb);
  }

  /** 一次收起 / 展开所有主枝（根节点始终保留） */
  toggleCollapseAll() {
    const anyExpanded = [...this.map.nodes.values()].some(
      (n) => n.depth > 0 && this.map.getChildren(n.id).length > 0 && !n.collapsed
    );
    if (!this.map.setBranchesCollapsed(anyExpanded)) return;
    this.afterCollapseChange();
    this.fitView();
  }

  /** 只保留前 levels 层：1 = 仅根节点，2 = 根 + 主枝，3 = 全部 */
  setVisibleLevels(levels) {
    this.map.setVisibleLevels(levels);
    this.afterCollapseChange();
    this.fitView();
  }

  /** 全局收起 / 展开后，把可见内容重新框进视野 */
  fitView() {
    const visible = [...this.map.nodes.values()].filter((n) => this.map.isVisible(n.id));
    if (!visible.length) return;

    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const node of visible) {
      const halfW = 132 * (node.size ?? 1);
      const halfH = 62 * (node.size ?? 1);
      minX = Math.min(minX, node.tx - halfW);
      maxX = Math.max(maxX, node.tx + halfW);
      minY = Math.min(minY, node.ty - halfH);
      maxY = Math.max(maxY, node.ty + halfH);
    }

    const padX = 150, padY = 140;
    const spanX = (maxX - minX) + padX * 2;
    const spanY = (maxY - minY) + padY * 2;
    const zoom = Math.min(1.12, Math.max(0.45, Math.min(innerWidth / spanX, innerHeight / spanY)));
    this.camera.tzoom = zoom;
    this.camera.tx = -((minX + maxX) / 2) * zoom;
    // 上下都有工具栏，重心略向下让出顶部空间
    this.camera.ty = -((minY + maxY) / 2) * zoom + 16;
  }

  /* ----------------------------------------------------------
     深潜推演：面板调用的原子操作
     ---------------------------------------------------------- */
  /** 进入推演：全屏进入「安静态」，只让正在理解的那一块保持明亮 */
  enterDive() {
    document.body.classList.add('is-diving');
    const settings = document.getElementById('settings-panel');
    if (settings) settings.hidden = true;
    const help = document.getElementById('help-overlay');
    if (help) help.hidden = true;
  }

  /** 退出推演：节点与推导轨迹都留在图上，只是回到常规亮度 */
  exitDive() {
    document.body.classList.remove('is-diving');
    this.nodeView.setDiveFocus(null);
    this.linkLayer.setDiveFocus(null);
    this.fitView();
  }

  diveFocus(focus) {
    this.nodeView.setDiveFocus(focus);
    this.linkLayer.setDiveFocus(focus);
  }

  setDiveTrail(ids) {
    this.linkLayer.setTrail(ids);
  }

  /** 在焦点枝下长出一个推演节点，并给它打上 ①②③ 的序号烙印 */
  diveDerive(parentId, text, step, label) {
    const node = this.map.addNode(parentId, text, { dive: { step, label }, size: 0.92 });
    if (!node) return null;
    this.sync();
    const rgb = PALETTE[node.accentIndex % PALETTE.length].rgb;
    // 粒子先落在「它将要待的位置」上，视觉上像有东西提前站好了
    this.effects.burst(node.tx, node.ty, rgb, 16);
    this.effects.ripple(node.tx, node.ty, rgb);
    this.refreshContrast();
    return node;
  }

  diveUndoNode(id) {
    if (!id) return;
    this.map.removeAssociationsBy(id);
    this.map.removeNode(id);
    this.sync();
    this.refreshContrast();
  }

  /** 关联层：向另一条主枝真的牵一条虚线 */
  diveAssociate(originId, toText, label) {
    const target = this.map.findBranch(toText);
    if (!target) return null;
    const item = this.map.addAssociation(originId, target.id, label, originId);
    if (item) this.linkLayer.sync();
    return item;
  }

  /** 把若干节点框进指定矩形区域（深潜面板会在另一侧留白） */
  frameNodes(ids, region) {
    const nodes = ids.map((id) => this.map.getNode(id)).filter(Boolean);
    if (!nodes.length) return;

    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const node of nodes) {
      const halfW = 148 * (node.size ?? 1);
      const halfH = 72 * (node.size ?? 1);
      minX = Math.min(minX, node.tx - halfW);
      maxX = Math.max(maxX, node.tx + halfW);
      minY = Math.min(minY, node.ty - halfH);
      maxY = Math.max(maxY, node.ty + halfH);
    }

    const area = region ?? { x0: 80, x1: innerWidth - 80, y0: 120, y1: innerHeight - 160 };
    const availW = Math.max(260, area.x1 - area.x0);
    const availH = Math.max(220, area.y1 - area.y0);
    // 上限 0.95：宁可留白，也不要把取景推到贴边
    const zoom = Math.min(
      0.95,
      Math.max(0.46, Math.min(availW / (maxX - minX), availH / (maxY - minY)))
    );

    this.camera.tzoom = zoom;
    this.camera.tx = (area.x0 + area.x1) / 2 - innerWidth / 2 - ((minX + maxX) / 2) * zoom;
    this.camera.ty = (area.y0 + area.y1) / 2 - innerHeight / 2 - ((minY + maxY) / 2) * zoom;
  }

  afterCollapseChange() {
    const visible = (id) => !!id && this.map.isVisible(id);
    let primary = this.selectedId;
    let list = this.selectedIds.filter(visible);

    // 主角被自己或祖先收起来了：把选择上移到最近的可见祖先
    if (primary && !visible(primary)) {
      let cursor = this.map.getNode(primary)?.parentId
        ? this.map.getNode(this.map.getNode(primary).parentId)
        : null;
      while (cursor && !visible(cursor.id)) {
        cursor = cursor.parentId ? this.map.getNode(cursor.parentId) : null;
      }
      primary = cursor ? cursor.id : this.map.rootId;
      if (!list.includes(primary)) list = [primary, ...list];
    } else if (!primary && list.length) {
      primary = list[0];
    }

    // 被收起来的那些也从选区里剔掉，别让「已选 8 个」里藏着看不见的节点
    this.setSelection(list, primary, { silent: true });
    this.syncNodeStylePanel();
    this.selectionBar?.update();
    this.sync();
    this.syncCollapseButtons();
    this.refreshContrast();
  }

  /** 工具栏按钮文案与层级按钮高亮跟随当前状态 */
  syncCollapseButtons() {
    const anyExpanded = [...this.map.nodes.values()].some(
      (n) => n.depth > 0 && this.map.getChildren(n.id).length > 0 && !n.collapsed
    );
    const label = document.getElementById('btn-collapse-label');
    if (label) label.textContent = anyExpanded ? '收起分支' : '展开分支';
    document.getElementById('btn-collapse')?.classList.toggle('is-active', !anyExpanded);

    this.renderLevelPresets();
  }

  /**
   * 层级收起：按当前脑图的真实层数生成按钮，从「仅根」到「全部」任意一层都能停在。
   * 图变深 / 变浅时按钮数量跟着变（maxLevel 变了才重建 DOM）。
   */
  renderLevelPresets() {
    const host = document.getElementById('level-presets');
    if (!host) return;
    const maxLevel = this.map.maxLevel;
    const active = this.currentVisibleLevels();

    if (host.dataset.max !== String(maxLevel)) {
      host.dataset.max = String(maxLevel);
      host.innerHTML = Array.from({ length: maxLevel }, (_, index) => {
        const level = index + 1;
        const label = level === 1 ? '仅根' : level === maxLevel ? '全部' : `${level} 级`;
        const title =
          level === 1 ? '只留根节点' : level === maxLevel ? `全部展开（共 ${maxLevel} 级）` : `显示到第 ${level} 级`;
        return `<button class="level-preset" data-level="${level}" title="${title}">${label}</button>`;
      }).join('');
      host.querySelectorAll('.level-preset').forEach((btn) => {
        btn.addEventListener('click', () => this.setVisibleLevels(Number(btn.dataset.level)));
      });
    }

    host.querySelectorAll('.level-preset').forEach((btn) => {
      btn.classList.toggle('is-active', Number(btn.dataset.level) === active);
    });

    const tip = document.getElementById('level-tip');
    if (tip) {
      const total = this.map.nodes.size;
      const visible = [...this.map.nodes.values()].filter((n) => this.map.isVisible(n.id)).length;
      const state =
        active === 0
          ? '自定义（有单独收起的枝）'
          : active === maxLevel
            ? '全部'
            : `第 ${active} 级`;
      tip.textContent = `图上共 ${maxLevel} 级 · 当前显示 ${state} · 可见 ${visible} / ${total} 个节点`;
    }
  }

  /** 推算当前「完整可见」的层数，用于层级按钮高亮 */
  currentVisibleLevels() {
    const maxLevel = this.map.maxLevel;
    for (let level = 1; level <= maxLevel; level += 1) {
      const fits = [...this.map.nodes.values()].every((n) => {
        const hasKids = this.map.getChildren(n.id).length > 0;
        if (!hasKids) return true;
        return n.depth >= level - 1 ? n.collapsed : !n.collapsed;
      });
      if (fits) return level;
    }
    return 0;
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
    on('btn-marquee', () => this.setMarqueeMode(!this.marqueeMode));
    on('btn-collapse', () => this.toggleCollapseAll());
    on('btn-dive', () => this.dive?.toggle());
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

    // 示例脑图切换（带参数重新载入，避免重建整套视图状态）
    document.querySelectorAll('.demo-preset').forEach((button) => {
      const isActive = button.dataset.demo === this.demoId;
      button.classList.toggle('is-active', isActive);
      button.addEventListener('click', () => {
        if (button.dataset.demo === this.demoId) return;
        const url = new URL(location.href);
        url.searchParams.set('demo', button.dataset.demo);
        location.href = url.toString();
      });
    });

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

  /** 每节点材质样式面板 */
  bindNodeStyle() {
    const fields = {
      radius: 'ns-radius',
      light: 'ns-light',
      refraction: 'ns-refraction',
      depth: 'ns-depth',
      dispersion: 'ns-dispersion',
      frost: 'ns-frost',
      spread: 'ns-spread',
      tintStrength: 'ns-tint',
    };
    const labels = {
      radius: 'ns-radius-value',
      light: 'ns-light-value',
      refraction: 'ns-refraction-value',
      depth: 'ns-depth-value',
      dispersion: 'ns-dispersion-value',
      frost: 'ns-frost-value',
      spread: 'ns-spread-value',
      tintStrength: 'ns-tint-value',
    };

    const updateFromField = (key, value) => {
      const node = this.map.getNode(this.selectedId);
      if (!node) return;
      node.style[key] = key === 'tintStrength' ? value / 100 : value;
      this.nodeView.applyStyle(node);
      this.contrast.update(innerWidth, innerHeight);
      const label = document.getElementById(labels[key]);
      if (label) {
        label.textContent = key === 'radius' ? `${value}px`
          : key === 'tintStrength' ? `${(value / 100).toFixed(1)}×`
          : String(value);
      }
      this.markActivePreset();
    };

    for (const [key, id] of Object.entries(fields)) {
      const el = document.getElementById(id);
      if (!el) continue;
      el.addEventListener('input', (event) => updateFromField(key, Number(event.target.value)));
    }

    document.getElementById('ns-text-mode')?.addEventListener('change', (event) => {
      const node = this.map.getNode(this.selectedId);
      if (!node) return;
      node.style.textMode = event.target.value;
      this.contrast.update(innerWidth, innerHeight);
    });

    document.querySelectorAll('.style-preset').forEach((button) => {
      button.addEventListener('click', () => {
        const node = this.map.getNode(this.selectedId);
        if (!node) return;
        const preset = STYLE_PRESETS[button.dataset.style];
        if (!preset) return;
        node.style = { ...node.style, ...preset.style };
        this.nodeView.applyStyle(node);
        this.contrast.update(innerWidth, innerHeight);
        this.syncNodeStylePanel();
      });
    });

    document.getElementById('ns-apply-all')?.addEventListener('click', () => {
      const source = this.map.getNode(this.selectedId);
      if (!source) return;
      for (const node of this.map.nodes.values()) {
        node.style = { ...source.style };
        this.nodeView.applyStyle(node);
      }
      this.contrast.update(innerWidth, innerHeight);
    });
  }

  /** 同步面板显示到当前选中节点 */
  syncNodeStylePanel() {
    const node = this.map.getNode(this.selectedId);
    const empty = document.getElementById('node-style-empty');
    const controls = document.getElementById('node-style-controls');
    const name = document.getElementById('node-style-name');
    if (!empty || !controls) return;

    if (!node) {
      empty.hidden = false;
      controls.hidden = true;
      if (name) name.textContent = '未选择';
      return;
    }
    empty.hidden = true;
    controls.hidden = false;
    if (name) name.textContent = node.text;

    const s = node.style;
    const values = {
      'ns-radius': s.radius,
      'ns-light': s.light,
      'ns-refraction': s.refraction,
      'ns-depth': s.depth,
      'ns-dispersion': s.dispersion,
      'ns-frost': s.frost,
      'ns-spread': s.spread,
      'ns-tint': Math.round((s.tintStrength ?? 1) * 100),
    };
    for (const [id, value] of Object.entries(values)) {
      const el = document.getElementById(id);
      if (el) el.value = value;
    }
    const labelValues = {
      'ns-radius-value': `${s.radius}px`,
      'ns-light-value': s.light,
      'ns-refraction-value': s.refraction,
      'ns-depth-value': s.depth,
      'ns-dispersion-value': s.dispersion,
      'ns-frost-value': s.frost,
      'ns-spread-value': s.spread,
      'ns-tint-value': `${(s.tintStrength ?? 1).toFixed(1)}×`,
    };
    for (const [id, value] of Object.entries(labelValues)) {
      const el = document.getElementById(id);
      if (el) el.textContent = value;
    }
    const textMode = document.getElementById('ns-text-mode');
    if (textMode) textMode.value = s.textMode ?? 'white';
    this.markActivePreset();
  }

  markActivePreset() {
    const node = this.map.getNode(this.selectedId);
    document.querySelectorAll('.style-preset').forEach((button) => {
      const preset = STYLE_PRESETS[button.dataset.style];
      if (!preset) return;
      // 预设 key 与 appearance 不完全一致（色散=clear、胶囊=tinted），
      // 因此逐字段比对，滑块改动后高亮也会正确消失
      const match = !!node && Object.entries(preset.style).every(
        ([key, value]) => node.style[key] === value
      );
      button.classList.toggle('is-active', match);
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
