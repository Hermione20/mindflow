/**
 * interactions.js — 指针 / 滚轮 / 键盘交互
 *
 * 拖拽策略：拖动父节点时，整棵子树的目标位置一起平移，
 * 子节点的弹簧会产生“尾巴跟随”般的延迟流动感。
 *
 * 关键修复：指针捕获只在真正开始拖拽后才设置。
 * 若在 pointerdown 立即捕获，dblclick 事件目标会被重定向到捕获元素，
 * 导致“双击文字”永远被识别成“双击节点”。
 */

import { Marquee } from './selection.js';

export class Interactions {
  constructor({ map, camera, nodeView, stage, app }) {
    this.map = map;
    this.camera = camera;
    this.nodeView = nodeView;
    this.stage = stage;
    this.app = app;

    this.nodeDrag = null;
    this.resizeDrag = null;
    this.panDrag = null;
    this.lastPointer = { x: 0, y: 0 };
    this.editingId = null;
    this.clickTimer = null;        // 区分单击与双击
    this.suppressClickUntil = 0;   // 拖拽后抑制 click
    this.spaceDown = false;        // 框选模式下按住空格临时平移

    this.marquee = new Marquee({ app, stage });

    this.bindStage();
  }

  /** 为单个节点绑定事件（由 NodeView.create 后调用） */
  bindNode(node) {
    const element = this.nodeView.getElement(node.id);
    if (!element || element.dataset.bound === '1') return;
    element.dataset.bound = '1';

    const body = element.querySelector('.node__body');
    const label = element.querySelector('.node__label');
    const handle = element.querySelector('.node__resize');

    /* ---------------- 节点拖拽 ---------------- */
    body.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      // 角标是收起 / 展开按钮，按下时不启动拖拽
      if (event.target.closest?.('.node__badge')) {
        event.stopPropagation();
        return;
      }
      if (this.editingId === node.id) return;
      event.stopPropagation();

      // Shift / Ctrl / Cmd + 点节点 = 加进选区或移出；否则按下即（重新）选它
      const additive = event.shiftKey || event.ctrlKey || event.metaKey;
      if (additive) this.app.toggleInSelection(node.id);
      else if (!this.app.isSelected(node.id)) this.app.select(node.id);

      // 拖一个已选中的节点 = 拖走整片选区（连同各自的子树）
      const roots =
        this.app.isSelected(node.id) && this.app.selection.size > 1
          ? this.app.selectedIds
          : [node.id];
      const set = new Set();
      for (const id of roots) {
        set.add(id);
        for (const d of this.map.getDescendants(id)) set.add(d.id);
      }

      const world = this.camera.toWorld(event.clientX, event.clientY, innerWidth, innerHeight);
      const origin = new Map(
        [...set].map((id) => {
          const n = this.map.getNode(id);
          return [id, { tx: n.tx, ty: n.ty }];
        })
      );

      this.nodeDrag = {
        id: node.id,
        element,
        startWorld: world,
        startClient: { x: event.clientX, y: event.clientY },
        origin,
        moved: false,
        lastWorld: world,
        lastTime: event.timeStamp,
        velocity: { x: 0, y: 0 },
      };
      element.classList.add('is-dragging');
      document.body.classList.add('is-interacting');
      // 不做指针捕获：捕获会把 dblclick 的目标改写成捕获元素，
      // 「双击文字」就再也进不了编辑。移动与松手统一交给 window 上的监听。
    });


    /* ---------------- 单击：切换持久的聚焦透明度 ----------------
       延迟 240ms 执行，若期间触发 dblclick 则取消，避免与新增/编辑冲突 */
    element.addEventListener('click', (event) => {
      event.stopPropagation();
      // 角标：收起 / 展开这棵子树（递归多级），不参与聚焦切换
      if (event.target.closest?.('.node__badge')) {
        this.app.toggleCollapse(node.id);
        return;
      }
      if (event.detail !== 1) return;
      if (performance.now() < this.suppressClickUntil) return;
      if (this.editingId === node.id) return;

      clearTimeout(this.clickTimer);
      this.clickTimer = setTimeout(() => {
        this.app.toggleFocus(node.id);
        this.clickTimer = null;
      }, 240);
    });

    /* ---------------- 双击：按坐标判定点在文字还是空白处 ---------------- */
    element.addEventListener('dblclick', (event) => {
      event.stopPropagation();
      if (event.target.closest?.('.node__badge')) return;
      clearTimeout(this.clickTimer);
      this.clickTimer = null;
      const rect = label.getBoundingClientRect();
      const overLabel =
        event.clientX >= rect.left - 2 &&
        event.clientX <= rect.right + 2 &&
        event.clientY >= rect.top - 2 &&
        event.clientY <= rect.bottom + 2;

      if (overLabel) this.startEdit(node.id);
      else this.app.addChild(node.id);
    });

    /* ---------------- 单节点缩放手柄 ---------------- */
    handle.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      event.stopPropagation();
      event.preventDefault();
      handle.setPointerCapture(event.pointerId);

      const nodeData = this.map.getNode(node.id);
      const center = this.camera.toScreen(nodeData.x, nodeData.y, innerWidth, innerHeight);
      this.resizeDrag = {
        id: node.id,
        pointerId: event.pointerId,
        startDist: Math.max(1, Math.hypot(event.clientX - center.x, event.clientY - center.y)),
        startSize: nodeData.size ?? 1,
      };
      element.classList.add('is-resizing');
      document.body.classList.add('is-interacting');
    });

    handle.addEventListener('pointermove', (event) => {
      const drag = this.resizeDrag;
      if (!drag || drag.id !== node.id) return;
      const nodeData = this.map.getNode(node.id);
      const center = this.camera.toScreen(nodeData.x, nodeData.y, innerWidth, innerHeight);
      const dist = Math.hypot(event.clientX - center.x, event.clientY - center.y);
      const size = Math.min(2.2, Math.max(0.55, drag.startSize * (dist / drag.startDist)));
      nodeData.size = size;
      this.nodeView.setNodeSize(node.id, size.toFixed(3));
    });

    const endResize = (event) => {
      const drag = this.resizeDrag;
      if (!drag || drag.id !== node.id) return;
      if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId);
      element.classList.remove('is-resizing');
      this.resizeDrag = null;
      document.body.classList.remove('is-interacting');
      this.app.refreshContrast();
    };
    handle.addEventListener('pointerup', endResize);
    handle.addEventListener('pointercancel', endResize);

    /* ---------------- 编辑提交 ---------------- */
    label.addEventListener('blur', () => this.commitEdit());
    label.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        this.commitEdit();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        this.cancelEdit();
      }
      event.stopPropagation();
    });
  }

  /* ----------------------------------------------------------
     节点拖拽：移动与松手都挂在 window 上
     拖到节点外面、快速甩动、指针越过顶栏都不会丢事件
     ---------------------------------------------------------- */
  onNodeDragMove(event) {
    const drag = this.nodeDrag;
    if (!drag) return;

    const travel = Math.hypot(
      event.clientX - drag.startClient.x,
      event.clientY - drag.startClient.y
    );
    if (travel <= 1.5) return;

    const world = this.camera.toWorld(event.clientX, event.clientY, innerWidth, innerHeight);
    const dx = world.x - drag.startWorld.x;
    const dy = world.y - drag.startWorld.y;
    drag.moved = true;

    // 整片选区（及各自的子树）一起走：位移相同，弹簧让它们各自带一点延迟
    for (const [id, original] of drag.origin) {
      const target = this.map.getNode(id);
      if (!target) continue;
      target.tx = original.tx + dx;
      target.ty = original.ty + dy;
    }

    // 记录瞬时速度，松手后给一点惯性，弹动更有动态感
    const dt = Math.max(8, event.timeStamp - drag.lastTime) / 1000;
    drag.velocity = {
      x: (world.x - drag.lastWorld.x) / dt,
      y: (world.y - drag.lastWorld.y) / dt,
    };
    drag.lastWorld = world;
    drag.lastTime = event.timeStamp;

    // 被拖拽节点本身瞬时跟随，子树由弹簧产生延迟感
    const dragged = this.map.getNode(drag.id);
    if (!dragged) return;
    dragged.x = dragged.tx;
    dragged.y = dragged.ty;
    dragged.vx = 0;
    dragged.vy = 0;
  }

  onNodeDragEnd() {
    const drag = this.nodeDrag;
    if (!drag) return;
    drag.element?.classList.remove('is-dragging');
    if (drag.moved) {
      this.suppressClickUntil = performance.now() + 350;
      // 松手时注入 25% 的瞬时速度，产生轻微过冲后回弹的动态感
      const dragged = this.map.getNode(drag.id);
      if (dragged) {
        dragged.vx = drag.velocity.x * 0.25;
        dragged.vy = drag.velocity.y * 0.25;
      }
    }
    this.nodeDrag = null;
    document.body.classList.remove('is-interacting');
    // 拖拽结束后立刻刷新一次对比度，让文字跟上新背景位置
    this.app.refreshContrast();
  }

  /** 画布平移 / 滚轮缩放 / 全局快捷键 */
  bindStage() {
    window.addEventListener('pointermove', (event) => this.onNodeDragMove(event));
    window.addEventListener('pointerup', () => this.onNodeDragEnd());
    window.addEventListener('pointercancel', () => this.onNodeDragEnd());

    this.stage.addEventListener('pointerdown', (event) => {
      // 中键：任何模式下都是平移（框选模式里尤其需要）
      if (event.button === 1) {
        this.panDrag = { x: event.clientX, y: event.clientY };
        this.stage.classList.add('is-panning');
        this.stage.setPointerCapture(event.pointerId);
        return;
      }
      if (event.button !== 0) return;

      // 框选：Shift + 拖（临时），或工具栏「框选」模式下直接拖（空格 / 中键仍可平移）
      const diving = document.body.classList.contains('is-diving');
      const wantMarquee = !diving && !this.spaceDown && (event.shiftKey || this.app.marqueeMode);
      if (wantMarquee) {
        this.marquee.begin(event.clientX, event.clientY, { additive: event.shiftKey });
        this.stage.classList.add('is-marqueeing');
        this.stage.setPointerCapture(event.pointerId);
        return;
      }

      // 空格是「临时平移」，不是「点空白」—— 这时不该清掉刚框好的一片
      if (!this.spaceDown && !event.shiftKey && !event.metaKey && !event.ctrlKey) this.app.select(null);
      this.panDrag = { x: event.clientX, y: event.clientY };
      this.stage.classList.add('is-panning');
      document.body.classList.add('is-interacting');
      this.stage.setPointerCapture(event.pointerId);
    });

    this.stage.addEventListener('pointermove', (event) => {
      if (this.marquee.active) {
        this.marquee.update(event.clientX, event.clientY);
        return;
      }
      if (!this.panDrag) return;
      const dx = event.clientX - this.panDrag.x;
      const dy = event.clientY - this.panDrag.y;
      this.panDrag = { x: event.clientX, y: event.clientY };
      this.camera.panBy(dx, dy);
    });

    const endPan = (event) => {
      if (this.marquee.active) {
        if (this.stage.hasPointerCapture(event.pointerId)) {
          this.stage.releasePointerCapture(event.pointerId);
        }
        this.marquee.end();
        document.body.classList.remove('is-interacting');
        return;
      }
      if (!this.panDrag) return;
      this.panDrag = null;
      this.stage.classList.remove('is-panning');
      document.body.classList.remove('is-interacting');
      if (this.stage.hasPointerCapture(event.pointerId)) this.stage.releasePointerCapture(event.pointerId);
      this.app.refreshContrast();
    };
    this.stage.addEventListener('pointerup', endPan);
    this.stage.addEventListener('pointercancel', endPan);

    this.stage.addEventListener(
      'wheel',
      (event) => {
        event.preventDefault();
        const factor = Math.pow(0.999, event.deltaY);
        this.camera.zoomAt(event.clientX, event.clientY, factor, innerWidth, innerHeight);
      },
      { passive: false }
    );

    window.addEventListener('keydown', (event) => {
      const el = document.activeElement;
      // 正在写东西（节点文字、输入框、下拉）时，快捷键让位给输入
      const typing =
        el?.contentEditable === 'true' || /^(INPUT|TEXTAREA|SELECT)$/.test(el?.tagName ?? '');
      if (typing) return;
      // 深潜模式接管键盘（1/2/3 作答、Enter 继续、← 回退、Esc 退出）
      if (document.body.classList.contains('is-diving')) return;

      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
        event.preventDefault();
        this.app.selectAll();
      } else if (event.key === 'Enter') this.app.addChild(this.app.selectedId ?? this.map.rootId);
      else if (event.key === 'Delete' || event.key === 'Backspace') this.app.deleteSelected();
      else if (event.key.toLowerCase() === 'd' && !event.ctrlKey && !event.metaKey) this.app.dive?.toggle();
      else if (event.key.toLowerCase() === 'c' && !event.ctrlKey && !event.metaKey && !event.altKey) {
        // C：收起 / 展开全部主枝；Shift+C：只处理当前选中的子树
        if (event.shiftKey) {
          if (this.app.selectedId) this.app.toggleCollapse(this.app.selectedId);
        } else {
          this.app.toggleCollapseAll();
        }
      }
      else if (event.key.toLowerCase() === 'l') this.app.relayout();
      else if (event.key.toLowerCase() === 'f') this.app.focus();
      else if (event.key.toLowerCase() === 'h') this.app.toggleLinks();
      else if (event.key === 'F2' && this.app.selectedId) {
        event.preventDefault();
        this.startEdit(this.app.selectedId);
      } else if (event.key === 'Escape') {
        // Esc 先退掉框选模式，再退掉选择 —— 两个状态各有各的出口
        if (this.app.marqueeMode) this.app.setMarqueeMode(false);
        else this.app.select(null);
      }
      else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        this.app.exportJSON();
      }
    });

    // 框选模式下按住空格 = 临时平移，手感跟专业编辑器一致
    window.addEventListener('keydown', (event) => {
      if (event.code === 'Space' && document.activeElement?.contentEditable !== 'true') {
        this.spaceDown = true;
        document.body.classList.add('is-space-pan');
        if (this.app.marqueeMode) event.preventDefault();
      }
    });
    window.addEventListener('keyup', (event) => {
      if (event.code === 'Space') {
        this.spaceDown = false;
        document.body.classList.remove('is-space-pan');
      }
    });
    window.addEventListener('blur', () => {
      this.spaceDown = false;
      document.body.classList.remove('is-space-pan');
    });

    // 鼠标柔光跟随（插值平滑）
    const glow = document.getElementById('cursor-glow');
    let gx = innerWidth / 2;
    let gy = innerHeight / 2;
    window.addEventListener('pointermove', (event) => {
      this.lastPointer = { x: event.clientX, y: event.clientY };
      glow.classList.add('is-visible');
    });
    window.addEventListener('pointerleave', () => glow.classList.remove('is-visible'));
    this.glow = glow;
    this.glowPos = { x: gx, y: gy };
  }

  /** 每帧更新柔光位置 */
  renderGlow() {
    const target = this.lastPointer;
    this.glowPos.x += (target.x - this.glowPos.x) * 0.12;
    this.glowPos.y += (target.y - this.glowPos.y) * 0.12;
    this.glow.style.transform = `translate3d(${this.glowPos.x}px, ${this.glowPos.y}px, 0)`;
  }

  /* ----------------------------------------------------------
     文字编辑
     ---------------------------------------------------------- */
  startEdit(id) {
    if (this.editingId) this.commitEdit();
    const node = this.map.getNode(id);
    if (!node) return;
    this.editingId = id;
    this.originalText = node.text;
    this.nodeView.setEditing(id, true);
  }

  commitEdit() {
    if (!this.editingId) return;
    const id = this.editingId;
    const entry = this.nodeView.elements.get(id);
    const text = entry?.label.textContent?.trim();
    this.nodeView.setEditing(id, false);
    if (text) this.map.updateText(id, text);
    else if (entry) entry.label.textContent = this.originalText;
    this.editingId = null;
    this.nodeView.sync();
  }

  cancelEdit() {
    if (!this.editingId) return;
    const id = this.editingId;
    const entry = this.nodeView.elements.get(id);
    if (entry) entry.label.textContent = this.originalText;
    this.nodeView.setEditing(id, false);
    this.editingId = null;
  }
}
