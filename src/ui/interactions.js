/**
 * interactions.js — 指针 / 滚轮 / 键盘交互
 *
 * 拖拽策略：拖动父节点时，整棵子树的目标位置一起平移，
 * 子节点的弹簧会产生“尾巴跟随”般的延迟流动感。
 */

export class Interactions {
  constructor({ map, camera, nodeView, stage, app }) {
    this.map = map;
    this.camera = camera;
    this.nodeView = nodeView;
    this.stage = stage;
    this.app = app;

    this.nodeDrag = null;
    this.panDrag = null;
    this.lastPointer = { x: 0, y: 0 };
    this.editingId = null;

    this.bindStage();
  }

  /** 为单个节点绑定事件（由 NodeView.create 后调用） */
  bindNode(node) {
    const element = this.nodeView.getElement(node.id);
    if (!element || element.dataset.bound === '1') return;
    element.dataset.bound = '1';

    const body = element.querySelector('.node__body');
    const label = element.querySelector('.node__label');

    body.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      event.stopPropagation();
      if (this.editingId === node.id) return;

      this.app.select(node.id);
      const world = this.camera.toWorld(event.clientX, event.clientY, innerWidth, innerHeight);
      const subtree = [node.id, ...this.map.getDescendants(node.id).map((n) => n.id)];
      const origin = new Map(
        subtree.map((id) => {
          const n = this.map.getNode(id);
          return [id, { tx: n.tx, ty: n.ty }];
        })
      );

      this.nodeDrag = { id: node.id, startWorld: world, origin, moved: false };
      element.classList.add('is-dragging');
      body.setPointerCapture(event.pointerId);
    });

    body.addEventListener('pointermove', (event) => {
      if (!this.nodeDrag || this.nodeDrag.id !== node.id) return;
      const world = this.camera.toWorld(event.clientX, event.clientY, innerWidth, innerHeight);
      const dx = world.x - this.nodeDrag.startWorld.x;
      const dy = world.y - this.nodeDrag.startWorld.y;
      if (Math.abs(dx) + Math.abs(dy) > 1.5) this.nodeDrag.moved = true;

      for (const [id, original] of this.nodeDrag.origin) {
        const target = this.map.getNode(id);
        if (!target) continue;
        target.tx = original.tx + dx;
        target.ty = original.ty + dy;
      }

      // 被拖拽节点本身瞬时跟随，子树由弹簧产生延迟感
      const dragged = this.map.getNode(node.id);
      dragged.x = dragged.tx;
      dragged.y = dragged.ty;
      dragged.vx = 0;
      dragged.vy = 0;
    });

    const endDrag = (event) => {
      if (!this.nodeDrag || this.nodeDrag.id !== node.id) return;
      element.classList.remove('is-dragging');
      if (body.hasPointerCapture(event.pointerId)) body.releasePointerCapture(event.pointerId);
      this.nodeDrag = null;
    };
    body.addEventListener('pointerup', endDrag);
    body.addEventListener('pointercancel', endDrag);

    // 双击空白区域新增子节点；双击文字进入编辑
    element.addEventListener('dblclick', (event) => {
      event.stopPropagation();
      if (event.target === label) {
        this.startEdit(node.id);
      } else {
        this.app.addChild(node.id);
      }
    });

    // 编辑提交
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
      if (this.stage.hasPointerCapture(event.pointerId)) this.stage.releasePointerCapture(event.pointerId);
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

      if (event.key === 'Enter') this.app.addChild(this.app.selectedId ?? this.map.rootId);
      else if (event.key === 'Delete' || event.key === 'Backspace') this.app.deleteSelected();
      else if (event.key.toLowerCase() === 'l') this.app.relayout();
      else if (event.key.toLowerCase() === 'f') this.app.focus();
      else if (event.key === 'Escape') this.app.select(null);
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
