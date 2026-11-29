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

      this.app.select(node.id);
      const world = this.camera.toWorld(event.clientX, event.clientY, innerWidth, innerHeight);
      const subtree = [node.id, ...this.map.getDescendants(node.id).map((n) => n.id)];
      const origin = new Map(
        subtree.map((id) => {
          const n = this.map.getNode(id);
          return [id, { tx: n.tx, ty: n.ty }];
        })
      );

      this.nodeDrag = {
        id: node.id,
        startWorld: world,
        startClient: { x: event.clientX, y: event.clientY },
        origin,
        moved: false,
        captured: false,
        lastWorld: world,
        lastTime: event.timeStamp,
        velocity: { x: 0, y: 0 },
      };
      element.classList.add('is-dragging');
      document.body.classList.add('is-interacting');
      // 不在此处 setPointerCapture —— 留给缩放手柄与双击文字正常触发
    });

    body.addEventListener('pointermove', (event) => {
      const drag = this.nodeDrag;
      if (!drag || drag.id !== node.id) return;

      const travel = Math.hypot(
        event.clientX - drag.startClient.x,
        event.clientY - drag.startClient.y
      );

      // 超过阈值才真正进入拖拽并捕获指针
      if (!drag.captured && travel > 4) {
        body.setPointerCapture(event.pointerId);
        drag.captured = true;
      }
      if (travel <= 1.5) return;

      const world = this.camera.toWorld(event.clientX, event.clientY, innerWidth, innerHeight);
      const dx = world.x - drag.startWorld.x;
      const dy = world.y - drag.startWorld.y;
      drag.moved = true;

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
      const dragged = this.map.getNode(node.id);
      dragged.x = dragged.tx;
      dragged.y = dragged.ty;
      dragged.vx = 0;
      dragged.vy = 0;
    });

    const endDrag = (event) => {
      const drag = this.nodeDrag;
      if (!drag || drag.id !== node.id) return;
      element.classList.remove('is-dragging');
      if (drag.captured && body.hasPointerCapture(event.pointerId)) {
        body.releasePointerCapture(event.pointerId);
      }
      if (drag.moved) {
        this.suppressClickUntil = performance.now() + 350;
        // 松手时注入 25% 的瞬时速度，产生轻微过冲后回弹的动态感
        const dragged = this.map.getNode(node.id);
        if (dragged) {
          dragged.vx = drag.velocity.x * 0.25;
          dragged.vy = drag.velocity.y * 0.25;
        }
      }
      this.nodeDrag = null;
      document.body.classList.remove('is-interacting');
      // 拖拽结束后立刻刷新一次对比度，让文字跟上新背景位置
      this.app.refreshContrast();
    };
    body.addEventListener('pointerup', endDrag);
    body.addEventListener('pointercancel', endDrag);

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

  /** 画布平移 / 滚轮缩放 / 全局快捷键 */
  bindStage() {
    this.stage.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      this.app.select(null);
      this.panDrag = { x: event.clientX, y: event.clientY };
      this.stage.classList.add('is-panning');
      document.body.classList.add('is-interacting');
      this.stage.setPointerCapture(event.pointerId);
    });

    this.stage.addEventListener('pointermove', (event) => {
      if (!this.panDrag) return;
      const dx = event.clientX - this.panDrag.x;
      const dy = event.clientY - this.panDrag.y;
      this.panDrag = { x: event.clientX, y: event.clientY };
      this.camera.panBy(dx, dy);
    });

    const endPan = (event) => {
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
      const typing = document.activeElement?.contentEditable === 'true';
      if (typing) return;
      // 深潜模式接管键盘（1/2/3 作答、Enter 继续、← 回退、Esc 退出）
      if (document.body.classList.contains('is-diving')) return;

      if (event.key === 'Enter') this.app.addChild(this.app.selectedId ?? this.map.rootId);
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
      } else if (event.key === 'Escape') this.app.select(null);
      else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        this.app.exportJSON();
      }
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
