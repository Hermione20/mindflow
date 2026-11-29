/**
 * selection.js — 框选（marquee）与多选工具条
 *
 * 设计取舍：
 *   画布空白处拖动本来是平移，所以框选走两个入口 ——
 *     · 按住 Shift 拖 = 临时框选（Shift 再加一次即可累加）
 *     · 工具栏「框选」= 常驻模式，此时空白处拖动即框选（空格仍可临时平移）
 *
 * 命中判定用「相交」而不是「完全包含」：只要圈到节点的一角就算选中，
 * 手感比要求整块圈进去宽容得多。节点屏幕矩形在按下瞬间快照一次 ——
 * 框选过程中相机不动，只有选框在变，所以不必每帧重排布局。
 */

export class Marquee {
  constructor({ app, stage }) {
    this.app = app;
    this.stage = stage;
    this.state = null;

    this.el = document.createElement('div');
    this.el.className = 'marquee';
    this.el.hidden = true;
    this.el.innerHTML = '<span class="marquee__count"></span>';
    document.body.appendChild(this.el);
    this.count = this.el.firstElementChild;
  }

  get active() {
    return !!this.state;
  }

  /** 按下：记下起点与所有可见节点的屏幕矩形 */
  begin(x, y, { additive = false } = {}) {
    const rects = new Map();
    for (const [id, entry] of this.app.nodeView.elements) {
      if (!this.app.map.isVisible(id)) continue;
      if (entry.root.classList.contains('is-hidden')) continue;
      const rect = entry.body.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) continue;
      rects.set(id, rect);
    }

    this.state = {
      x0: x,
      y0: y,
      x1: x,
      y1: y,
      moved: false,
      additive,
      rects,
      base: additive ? [...this.app.selection] : [],
      hits: [],
    };
  }

  update(x, y) {
    const s = this.state;
    if (!s) return;
    s.x1 = x;
    s.y1 = y;

    // 小于 4px 视为抖动，不进入框选（否则 Shift + 单击也会闪一下）
    if (!s.moved && Math.hypot(s.x1 - s.x0, s.y1 - s.y0) < 4) return;
    s.moved = true;

    const box = this.box();
    this.el.hidden = false;
    this.el.style.transform = `translate3d(${box.left}px, ${box.top}px, 0)`;
    this.el.style.width = `${box.width}px`;
    this.el.style.height = `${box.height}px`;

    const hits = [];
    for (const [id, rect] of s.rects) {
      if (
        rect.right > box.left &&
        rect.left < box.right &&
        rect.bottom > box.top &&
        rect.top < box.bottom
      ) {
        hits.push(id);
      }
    }
    s.hits = hits;

    this.count.textContent = hits.length ? String(hits.length) : '';
    this.el.classList.toggle('is-empty', hits.length === 0);

    // 边拖边亮：框扫过谁，谁立刻进入选中态
    this.app.setSelection([...s.base, ...hits], hits[0] ?? s.base[s.base.length - 1] ?? null, {
      silent: true,
    });
  }

  /** 松手：commit 或（没拖动时）当作点击空白 */
  end() {
    const s = this.state;
    if (!s) return;
    this.state = null;
    this.el.hidden = true;
    this.el.classList.remove('is-empty');
    this.stage.classList.remove('is-marqueeing');

    if (s.moved) {
      // 正式落定：刷新样式面板与工具条，补一次涟漪反馈
      this.app.setSelection([...s.base, ...s.hits], s.hits[0] ?? s.base[s.base.length - 1] ?? null);
      return;
    }
    // 没拖动 = 点空白：非累加时清空选择
    if (!s.additive) this.app.setSelection([], null);
  }

  cancel() {
    const s = this.state;
    if (!s) return;
    this.state = null;
    this.el.hidden = true;
    this.stage.classList.remove('is-marqueeing');
    this.app.setSelection(s.base, s.base[0] ?? null, { silent: true });
  }

  box() {
    const s = this.state;
    const left = Math.min(s.x0, s.x1);
    const top = Math.min(s.y0, s.y1);
    return {
      left,
      top,
      width: Math.abs(s.x1 - s.x0),
      height: Math.abs(s.y1 - s.y0),
      right: Math.max(s.x0, s.x1),
      bottom: Math.max(s.y0, s.y1),
    };
  }
}

/** 选中多个节点时浮出的一条小工具条 */
export class SelectionBar {
  constructor(app) {
    this.app = app;
    this.el = document.createElement('div');
    this.el.className = 'sel-bar';
    this.el.hidden = true;
    this.el.innerHTML = `
      <span class="sel-bar__count"><b>0</b> 个节点</span>
      <i class="sel-bar__sep"></i>
      <button type="button" data-act="collapse">收起</button>
      <button type="button" data-act="expand">展开</button>
      <button type="button" data-act="delete">删除</button>
      <i class="sel-bar__sep"></i>
      <button type="button" data-act="clear" title="取消选择 (Esc)">取消</button>
    `;
    document.body.appendChild(this.el);
    this.countEl = this.el.querySelector('.sel-bar__count b');

    this.el.addEventListener('click', (event) => {
      const btn = event.target.closest('button[data-act]');
      if (!btn) return;
      event.stopPropagation();
      const act = btn.dataset.act;
      if (act === 'collapse') this.app.setSelectionCollapsed(true);
      else if (act === 'expand') this.app.setSelectionCollapsed(false);
      else if (act === 'delete') this.app.deleteSelected();
      else if (act === 'clear') this.app.setSelection([], null);
    });
    // 别让点击穿透到画布（否则会顺手取消选择）
    this.el.addEventListener('pointerdown', (event) => event.stopPropagation());
  }

  update() {
    const n = this.app.selection?.size ?? 0;
    if (n < 2) {
      this.el.hidden = true;
      return;
    }
    this.countEl.textContent = String(n);
    this.el.hidden = false;
    // 重新触发一次入场动画（连续框选时不要每次都闪）
    this.el.classList.remove('is-pop');
    void this.el.offsetWidth;
    this.el.classList.add('is-pop');
  }
}
