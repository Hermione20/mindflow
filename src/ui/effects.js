/**
 * effects.js — 涟漪与粒子爆发的轻量级 DOM 特效
 * 所有特效放在 node-layer 内，自动继承相机变换，坐标即世界坐标。
 */

export class Effects {
  constructor(layer) {
    this.layer = layer;
    this.fx = document.createElement('div');
    this.fx.className = 'fx-layer';
    layer.appendChild(this.fx);
  }

  /** 点击节点时的扩散光环 */
  ripple(x, y, rgb) {
    const el = document.createElement('div');
    el.className = 'ripple';
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    el.style.setProperty('--fx-rgb', rgb);
    this.fx.appendChild(el);
    el.addEventListener('animationend', () => el.remove(), { once: true });
  }

  /** 新增节点时的粒子爆发 */
  burst(x, y, rgb, count = 12) {
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + Math.random() * 0.35;
      const distance = 34 + Math.random() * 46;
      const el = document.createElement('div');
      el.className = 'spark';
      el.style.left = `${x}px`;
      el.style.top = `${y}px`;
      el.style.setProperty('--fx-rgb', rgb);
      el.style.setProperty('--dx', `${Math.cos(angle) * distance}px`);
      el.style.setProperty('--dy', `${Math.sin(angle) * distance}px`);
      el.style.animationDelay = `${Math.random() * 0.08}s`;
      this.fx.appendChild(el);
      el.addEventListener('animationend', () => el.remove(), { once: true });
    }
  }

  /**
   * 候选落点预演：悬停选项时在「即将长出来的位置」放一个虚线空圈。
   * 只在脑图层内，坐标即世界坐标，随相机缩放，暗示「这里会多一块砖」。
   */
  ghost(x, y, rgb) {
    const el = document.createElement('div');
    el.className = 'candidate-ghost';
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    el.style.setProperty('--fx-rgb', rgb);
    el.innerHTML = '<span>?</span>';
    this.fx.appendChild(el);
    return el;
  }

  clearGhost(el) {
    if (!el) return;
    el.classList.add('is-leaving');
    setTimeout(() => el.remove(), 220);
  }
}
