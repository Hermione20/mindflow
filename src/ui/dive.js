/**
 * dive.js — 深潜推演面板（引导式理解模式）
 *
 * 它把脑图从「一张图」变成「一次推导」：
 *   选一个入口 → 回答五个逐步加深的问题 → 每答一步，图上长出一块你自己的砖。
 *
 * 编排上的三个讲究：
 *   1. 一次只前进一步，未答完的层不剧透；
 *   2. 悬停选项时在图上预演落点（虚线空圈），让「选择」有物理感；
 *   3. 每步结束相机重新取景，把「焦点 + 已长出的节点」框在面板左侧的空白里。
 */

import { DiveSession, optionNodeText, trailIds } from '../core/dive.js';
import { DIVE_SCRIPTS } from '../data/dive.js';
import { PALETTE } from '../config.js';

const CIRCLED = ['①', '②', '③', '④', '⑤', '⑥', '⑦'];

/** 五层阶梯各在做什么 —— 开场时讲清楚方法，用户才知道自己在走什么 */
const LADDER = [
  ['直觉', '先用一个熟悉的经验给它落地'],
  ['机制', '拆开它：谁下令、谁执行、中间隔几步'],
  ['边界', '找一个反例，看它什么时候不成立'],
  ['关联', '和旁边的概念牵上手，知识才成网'],
  ['迁移', '搬进你自己的场景，才算真的懂'],
];

export class DivePanel {
  constructor(app) {
    this.app = app;
    this.map = app.map;
    this.script = DIVE_SCRIPTS[app.demoId] ?? null;
    this.session = new DiveSession(this.script);
    this.active = false;
    this.focusId = null;
    this.ghost = null;
    this.ghostKey = '';

    this.el = document.getElementById('dive-root');
    if (!this.el || !this.script) return;
    this.build();
  }

  get available() {
    return !!this.el && !!this.script?.targets?.length;
  }

  /* ----------------------------------------------------------
     骨架
     ---------------------------------------------------------- */
  build() {
    this.el.innerHTML = `
      <aside class="dive-panel glass-panel" hidden>
        <header class="dive-head">
          <span class="dive-eyebrow"><i class="dive-signal"></i>深潜<b>DIVE</b></span>
          <button class="dive-close" data-action="close" aria-label="退出深潜">×</button>
        </header>
        <nav class="dive-rail" aria-label="推演进度"></nav>
        <div class="dive-body"></div>
        <footer class="dive-foot"></footer>
      </aside>
    `;
    this.panel = this.el.querySelector('.dive-panel');
    this.rail = this.el.querySelector('.dive-rail');
    this.body = this.el.querySelector('.dive-body');
    this.foot = this.el.querySelector('.dive-foot');

    this.el.addEventListener('click', (event) => this.onClick(event));
    this.el.addEventListener('pointerover', (event) => this.onHover(event));
    this.el.addEventListener('pointerout', (event) => this.onPointerOut(event));
    this.body.addEventListener('scroll', () => this.syncScrollFade(), { passive: true });
    window.addEventListener('keydown', (event) => this.onKey(event));
    // 视口变化（转屏、拉窗口）后重新取景：面板换位置了，地图也得重新构图
    window.addEventListener('resize', () => {
      if (!this.active) return;
      clearTimeout(this.resizeTimer);
      this.resizeTimer = setTimeout(() => {
        if (!this.active) return;
        this.applyFocus();
        if (this.session.phase === 'intro') this.frameIntro();
        else this.frameFocus();
      }, 180);
    });
  }

  /* ----------------------------------------------------------
     开关
     ---------------------------------------------------------- */
  toggle() {
    if (this.active) this.close();
    else this.open();
  }

  open() {
    if (!this.available) return;
    // 与外观看板互斥，避免两块玻璃叠在一起
    const settings = document.getElementById('settings-panel');
    if (settings) settings.hidden = true;

    this.active = true;
    this.panel.hidden = false;
    requestAnimationFrame(() => this.panel.classList.add('is-open'));

    this.session.reset();
    this.focusId = null;
    this.app.setDiveTrail([]);
    this.app.enterDive();
    this.render();
    this.frameIntro();
    document.getElementById('btn-dive')?.classList.add('is-active');
  }

  close() {
    if (!this.active) return;
    this.active = false;
    this.clearGhost();
    this.panel.classList.remove('is-open');
    setTimeout(() => {
      if (!this.active) this.panel.hidden = true;
    }, 280);
    this.app.exitDive();
    document.getElementById('btn-dive')?.classList.remove('is-active');
  }

  /* ----------------------------------------------------------
     状态流转
     ---------------------------------------------------------- */
  begin(target) {
    if (!target) return;
    const branch = this.map.findBranch(target.branch);
    if (!branch) return;

    // 同一个概念重新深潜：先把上一次的推演节点收走，保持图面干净
    this.clearBranchDive(branch.id);
    if (branch.collapsed) this.map.setCollapsed(branch.id, false);

    this.focusId = branch.id;
    this.session.begin(target);
    this.render();
    this.applyFocus();
    this.updateTrail();
    this.frameFocus();
  }

  chooseOption(optionIndex) {
    const s = this.session;
    if (s.phase !== 'ask' || s.reviewAt !== null) return;
    const layer = s.layer;
    const option = layer?.options?.[optionIndex];
    const parent = this.map.getNode(this.focusId);
    if (!option || !parent) return;

    this.clearGhost();

    const node = this.app.diveDerive(
      parent.id,
      optionNodeText(option),
      s.step + 1,
      layer.label
    );
    if (!node) return;
    s.answer(optionIndex, node.id);

    // 关联层：真的在图上向另一条主枝牵一条虚线（不写字，弧线本身就是话）
    if (option.link) this.app.diveAssociate(node.id, option.link, '');

    this.paintChoice(optionIndex, true);
    this.insertInsight(option, true);
    this.panel.dataset.phase = s.phase;
    this.renderFoot();
    this.renderRail();
    this.updateTrail();

    // 等新节点从父节点弹出去一点，再重新取景，动作才有先后
    setTimeout(() => {
      this.applyFocus();
      this.frameFocus();
    }, 280);
  }

  advance() {
    const result = this.session.advance();
    this.render();
    this.applyFocus();
    this.updateTrail();
    this.frameFocus();
    if (result === 'done') this.celebrate();
  }

  undo() {
    const nodeId = this.session.undo();
    if (nodeId) this.app.diveUndoNode(nodeId);
    this.render();
    this.applyFocus();
    this.updateTrail();
    this.frameFocus();
  }

  review(step) {
    if (!this.session.review(step)) return;
    this.render();
    this.applyFocus();
  }

  unreview() {
    this.session.clearReview();
    this.render();
    this.applyFocus();
    this.frameFocus();
  }

  toIntro() {
    this.session.reset();
    this.focusId = null;
    this.app.setDiveTrail([]);
    this.render();
    this.applyFocus();
    this.frameIntro();
  }

  /** 清掉某条主枝下已有的推演节点：同一概念重新深潜时先归零 */
  clearBranchDive(branchId) {
    const doomed = this.map.getChildren(branchId).filter((node) => node.dive);
    for (const node of doomed) this.app.diveUndoNode(node.id);
  }

  clearSession() {
    for (const node of [...this.map.nodes.values()]) {
      if (node.dive) this.app.diveUndoNode(node.id);
    }
    this.app.sync();
    this.toIntro();
  }

  /** 收束时让五个节点依次亮一下，像把整条路径再走一遍 */
  celebrate() {
    const answers = this.session.answers;
    answers.forEach((answer, index) => {
      const node = this.map.getNode(answer.nodeId);
      if (!node) return;
      setTimeout(() => {
        this.app.effects.ripple(node.x, node.y, PALETTE[node.accentIndex % PALETTE.length].rgb);
      }, index * 170);
    });
  }

  /* ----------------------------------------------------------
     渲染
     ---------------------------------------------------------- */
  render() {
    const s = this.session;
    this.panel.dataset.phase = s.phase;
    this.renderRail();
    if (s.phase === 'intro') this.renderIntro();
    else if (s.phase === 'done') this.renderDone();
    else this.renderStep();
    this.renderFoot();
    // 换层就回到顶部：上一层的滚动位置对新内容没有意义
    this.body.scrollTop = 0;
    this.syncScrollFade();
  }

  /**
   * 内容超出时给底部一层渐隐 —— 不是装饰，是「还有下文」的唯一暗示。
   * 滚到底就收起来，避免最后一行永远蒙着雾。
   */
  syncScrollFade() {
    const el = this.body;
    const overflow = el.scrollHeight - el.clientHeight > 4;
    const atEnd = el.scrollTop + el.clientHeight >= el.scrollHeight - 4;
    el.classList.toggle('is-scrollable', overflow);
    el.classList.toggle('is-scrolled-end', !overflow || atEnd);
  }

  renderRail() {
    const s = this.session;
    if (!s.target) {
      this.rail.innerHTML = '<span class="dive-rail__idle">选择一个入口 · 共 5 层推演</span>';
      return;
    }
    this.rail.innerHTML = s.layers
      .map((layer, index) => {
        const answered = !!s.answerAt(index);
        const state = [
          'dive-tick',
          answered ? 'is-done' : '',
          index === s.layerIndex && s.phase !== 'done' ? 'is-current' : '',
        ]
          .filter(Boolean)
          .join(' ');
        return `<button class="${state}" data-action="review" data-step="${index}"
                  ${answered ? '' : 'disabled'} title="第 ${index + 1} 层 · ${layer.label}">
                  <i></i><em>${layer.label}</em>
                </button>`;
      })
      .join('');
  }

  renderIntro() {
    const s = this.session;
    this.body.innerHTML = `
      <p class="dive-lead">${s.script.lead}</p>
      <div class="dive-targets">
        ${s.targets
          .map(
            (target) => `
          <button class="dive-target" data-action="target" data-id="${target.id}">
            <span class="dive-target__label">${target.label}</span>
            <span class="dive-target__hook">${target.hook}</span>
            <i class="dive-target__go" aria-hidden="true"></i>
          </button>`
          )
          .join('')}
      </div>
      <ul class="dive-ladder">
        ${LADDER.map(
          ([label, desc], index) => `
          <li class="dive-ladder__item">
            <span class="dive-ladder__no">${CIRCLED[index]}</span>
            <span class="dive-ladder__label">${label}</span>
            <span class="dive-ladder__desc">${desc}</span>
          </li>`
        ).join('')}
      </ul>
      <p class="dive-note">悬停可以在地图上先看看这条枝；选它，就进入五层推演。</p>
    `;
  }

  renderStep() {
    const s = this.session;
    const layer = s.layer;
    if (!layer) return;
    const index = s.layerIndex;
    const answer = s.answerAt(index);
    const reviewing = s.reviewAt !== null;

    this.body.innerHTML = `
      <div class="dive-step">
        <span class="dive-step__no">${CIRCLED[index] ?? index + 1}</span>
        <span class="dive-step__name">${layer.label}<em>${layer.en}</em></span>
        <span class="dive-step__count">${index + 1}<b>/${s.total}</b></span>
      </div>
      <h2 class="dive-prompt">${layer.prompt}</h2>
      <div class="dive-options">
        ${layer.options
          .map(
            (option, i) => `
          <button class="dive-option" data-action="option" data-i="${i}" ${reviewing ? 'disabled' : ''}>
            <i class="dive-option__key">${i + 1}</i>
            <span class="dive-option__text">${option.label}</span>
            <i class="dive-option__check" aria-hidden="true"></i>
          </button>`
          )
          .join('')}
      </div>
      <div class="dive-insight-slot"></div>
      ${reviewing ? '<p class="dive-review-note">正在回看第 ' + (index + 1) + ' 层 —— 这一步已经长在图上。</p>' : ''}
    `;

    if (answer) {
      this.paintChoice(answer.optionIndex, false);
      this.insertInsight(layer.options[answer.optionIndex], false);
    }
  }

  renderDone() {
    const s = this.session;
    const summary = s.summary();
    this.body.innerHTML = `
      <div class="dive-finish">
        <span class="dive-finish__kicker">路径完成 · ${s.total} 层</span>
        <h2 class="dive-finish__title">你现在能这样讲「${s.target.label}」</h2>
        <p class="dive-finish__closing">${s.target.closing}</p>
      </div>
      <ol class="dive-path">
        ${summary
          .map(
            (item) => `
          <li class="dive-path__item">
            <span class="dive-path__no">${CIRCLED[item.step - 1]}</span>
            <div class="dive-path__text">
              <span class="dive-path__layer">${item.layerLabel}</span>
              <b>${item.label}</b>
              <em>${item.insight}</em>
            </div>
          </li>`
          )
          .join('')}
      </ol>
    `;
  }

  renderFoot() {
    const s = this.session;
    const isLast = s.step >= s.total - 1;

    if (s.phase === 'intro') {
      this.foot.innerHTML = '<span class="dive-kbd">选好入口后，用 <b>1</b>–<b>3</b> 作答 · <b>Esc</b> 退出</span>';
      return;
    }
    // 回看优先于「提问 / 已答」：回看状态下只给一个「回到当前」的出口
    if (s.reviewAt !== null) {
      this.foot.innerHTML = `
        <button class="dive-btn dive-btn--ghost" data-action="undo" ${s.answers.length ? '' : 'disabled'}>回退</button>
        <button class="dive-btn dive-btn--primary" data-action="unreview">回到第 ${s.step + 1} 层</button>
      `;
      return;
    }
    if (s.phase === 'ask') {
      this.foot.innerHTML = `
        <button class="dive-btn dive-btn--ghost" data-action="undo" ${s.answers.length ? '' : 'disabled'}>回退</button>
        <span class="dive-kbd">按 <b>1</b>–<b>3</b> 作答</span>
      `;
      return;
    }
    if (s.phase === 'reveal') {
      this.foot.innerHTML = `
        <button class="dive-btn dive-btn--ghost" data-action="undo">回退</button>
        <button class="dive-btn dive-btn--primary" data-action="next">
          ${isLast ? '看看整条路径' : '继续'} <i>→</i>
        </button>
      `;
      return;
    }
    this.foot.innerHTML = `
      <button class="dive-btn dive-btn--ghost" data-action="restart">换一个入口</button>
      <button class="dive-btn dive-btn--ghost" data-action="clear">清除推演</button>
      <button class="dive-btn dive-btn--primary" data-action="copy">复制路径</button>
    `;
  }

  /** 标记选中项：其余选项退到背景里，形成明确的「选择已发生」 */
  paintChoice(optionIndex, animate) {
    const buttons = [...this.body.querySelectorAll('.dive-option')];
    buttons.forEach((button, index) => {
      const chosen = index === optionIndex;
      button.classList.toggle('is-chosen', chosen);
      button.classList.toggle('is-muted', !chosen);
      button.disabled = !chosen;
      if (chosen && animate) {
        button.classList.remove('is-pop');
        void button.offsetWidth;
        button.classList.add('is-pop');
      }
    });
  }

  insertInsight(option, animate) {
    const slot = this.body.querySelector('.dive-insight-slot');
    if (!slot || !option) return;
    slot.innerHTML = `
      <div class="dive-insight${animate ? ' is-in' : ''}">
        <span class="dive-insight__label">洞察</span>
        <p>${option.insight}</p>
      </div>
    `;
  }

  /* ----------------------------------------------------------
     与地图的联动
     ---------------------------------------------------------- */
  /** 保留明亮的集合：焦点 + 它的子节点 + 联想端点（推演时不带根，根退成背景） */
  keepIds(focusId, includeRoot = false) {
    const keep = new Set();
    if (includeRoot) keep.add(this.map.rootId);
    const focus = this.map.getNode(focusId);
    if (!focus) return keep;
    keep.add(focus.id);
    for (const kid of this.map.getChildren(focus.id)) keep.add(kid.id);
    for (const assoc of this.map.associations) {
      keep.add(assoc.from);
      keep.add(assoc.to);
    }
    return keep;
  }

  applyFocus() {
    if (!this.active) return;
    if (this.session.phase === 'intro') {
      const root = this.map.getNode(this.map.rootId);
      if (!root) return;
      this.app.diveFocus({
        focusId: root.id,
        keep: new Set([root.id, ...this.map.getChildren(root.id).map((n) => n.id)]),
      });
      return;
    }
    const focusId = this.focusId;
    if (!focusId) return;
    this.app.diveFocus({ focusId, keep: this.keepIds(focusId) });
  }

  frameIds() {
    const focus = this.map.getNode(this.focusId);
    if (!focus) return [];
    const ids = [focus.id, ...this.map.getChildren(focus.id).map((n) => n.id)];
    for (const assoc of this.map.associations) {
      if (assoc.from === focus.id) ids.push(assoc.to);
      if (assoc.to === focus.id) ids.push(assoc.from);
    }
    return ids;
  }

  frameFocus() {
    const ids = this.frameIds();
    if (ids.length) this.app.frameNodes(ids, this.region());
  }

  frameIntro() {
    const root = this.map.getNode(this.map.rootId);
    if (!root) return;
    const branches = this.map.getChildren(root.id).map((n) => n.id);
    this.app.diveFocus({
      focusId: root.id,
      keep: new Set([root.id, ...branches]),
    });
    this.app.frameNodes(branches.length ? branches : [root.id], this.region());
  }

  updateTrail() {
    const s = this.session;
    const focus = this.focusId;
    this.app.setDiveTrail(focus ? [focus, ...trailIds(s)] : []);
  }

  /** 面板占据右侧（窄屏时占据底部），地图只能往剩下的区域里取景 */
  region() {
    const width = innerWidth;
    const height = innerHeight;
    const rect = this.panel.getBoundingClientRect();
    if (width >= 1000) {
      const x1 = Math.max(360, (rect.width ? rect.left : width - 420) - 28);
      return { x0: 40, x1, y0: 110, y1: height - 150 };
    }
    const y1 = Math.max(220, (rect.height ? rect.top : height - 380) - 24);
    return { x0: 32, x1: width - 32, y0: 100, y1 };
  }

  /* ----------------------------------------------------------
     预演：悬停选项时，先在图上标出会落在哪
     ---------------------------------------------------------- */
  /**
   * 悬停选项时，先在图上标出「它会落在哪」。
   * 落点交给模型算（predictChildSlot），预演圈才能和真实长出来的位置对上。
   */
  showGhost(optionIndex) {
    const key = `${this.focusId}:${optionIndex}`;
    if (this.ghostKey === key) return;
    const parent = this.map.getNode(this.focusId);
    if (!parent) return;
    const spot = this.map.predictChildSlot(parent.id);
    if (!spot) return;
    this.clearGhost();
    const rgb = PALETTE[parent.accentIndex % PALETTE.length].rgb;
    this.ghost = this.app.effects.ghost(spot.x, spot.y, rgb);
    this.ghostKey = key;
  }

  clearGhost() {
    if (this.ghost) this.app.effects.clearGhost(this.ghost);
    this.ghost = null;
    this.ghostKey = '';
  }

  /* ----------------------------------------------------------
     事件
     ---------------------------------------------------------- */
  onHover(event) {
    if (!this.active) return;
    const option = event.target.closest?.('.dive-option');
    if (option && !option.disabled) {
      // 只有「还没作答」时才预演落点，避免在已有结果上再画一个空圈
      if (this.session.phase === 'ask') this.showGhost(Number(option.dataset.i));
      return;
    }
    if (this.session.phase !== 'intro') return;
    const target = event.target.closest?.('.dive-target');
    if (target) {
      const data = this.session.targets.find((t) => t.id === target.dataset.id);
      const branch = data ? this.map.findBranch(data.branch) : null;
      if (!branch) return;
      this.app.diveFocus({ focusId: branch.id, keep: this.keepIds(branch.id) });
      this.app.frameNodes(
        [branch.id, ...this.map.getChildren(branch.id).map((n) => n.id)],
        this.region()
      );    }
  }

  onPointerOut(event) {
    if (!this.active) return;
    const option = event.target.closest?.('.dive-option');
    if (option && !option.contains(event.relatedTarget)) this.clearGhost();

    const target = event.target.closest?.('.dive-target');
    if (target && !target.contains(event.relatedTarget)) this.applyFocus();
  }

  onClick(event) {
    const el = event.target.closest?.('[data-action]');
    if (!el) return;
    const action = el.dataset.action;

    if (action === 'close') this.close();
    else if (action === 'target') {
      this.begin(this.session.targets.find((t) => t.id === el.dataset.id));
    } else if (action === 'option') this.chooseOption(Number(el.dataset.i));
    else if (action === 'next') this.advance();
    else if (action === 'undo') this.undo();
    else if (action === 'review') this.review(Number(el.dataset.step));
    else if (action === 'unreview') this.unreview();
    else if (action === 'restart') this.toIntro();
    else if (action === 'clear') this.clearSession();
    else if (action === 'copy') this.copyPath(el);
  }

  onKey(event) {
    if (!this.active) return;
    // 正在编辑节点文字时，数字键属于内容而不是选项
    if (document.activeElement?.contentEditable === 'true') return;
    const phase = this.session.phase;

    if (event.key === 'Escape') {
      event.preventDefault();
      this.close();
      return;
    }
    if (phase === 'intro' || phase === 'done') return;

    if (/^[1-9]$/.test(event.key)) {
      const index = Number(event.key) - 1;
      if (phase === 'ask' && index < (this.session.layer?.options.length ?? 0)) {
        event.preventDefault();
        this.chooseOption(index);
      }
      return;
    }
    if (event.key === 'Enter' && phase === 'reveal') {
      event.preventDefault();
      this.advance();
      return;
    }
    if (event.key === 'Backspace' || event.key === 'ArrowLeft') {
      event.preventDefault();
      this.undo();
    }
  }

  async copyPath(button) {
    const text = this.session.toText();
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const area = document.createElement('textarea');
      area.value = text;
      document.body.appendChild(area);
      area.select();
      document.execCommand?.('copy');
      area.remove();
    }
    if (button) {
      const original = button.textContent;
      button.textContent = '已复制 ✓';
      button.classList.add('is-done');
      setTimeout(() => {
        button.textContent = original;
        button.classList.remove('is-done');
      }, 1600);
    }
  }
}
