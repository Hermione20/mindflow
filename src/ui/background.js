/**
 * background.js — 背景图加载控制器
 *
 * 解决的问题：
 *   1. 大图直链加载慢 → 预加载完成后才切换，避免白屏闪烁
 *   2. 重复切换反复请求 → Image / 解码结果缓存
 *   3. 加载失败或超时 → 保留当前背景并提示，绝不留下空白
 *   4. 切换生硬 → 双层交叉淡入淡出
 */

const LOAD_TIMEOUT = 9000; // 单张图片最长等待时间

export class BackgroundController {
  constructor({ layerA, layerB, statusEl, onReady }) {
    this.layers = [layerA, layerB];
    this.active = 0;
    this.statusEl = statusEl;
    this.onReady = onReady;

    /** @type {Map<string, HTMLImageElement>} 已成功解码的图片 */
    this.cache = new Map();
    /** @type {string} 当前正在显示 / 正在加载的图片地址 */
    this.current = '';
    this.token = 0; // 防止竞态：只接受最后一次请求的结果
  }

  /** 把 CSS 值（url('x') / 裸地址 / 渐变）规范化为可加载的 URL */
  static normalize(value) {
    if (!value) return '';
    const urlMatch = /^url\(['"]?(.*?)['"]?\)$/i.exec(value);
    const raw = urlMatch ? urlMatch[1] : value.trim();
    if (/^(linear|radial)-gradient/i.test(raw)) return raw;
    return raw;
  }

  /** 显示 / 隐藏加载状态 */
  setLoading(loading) {
    if (!this.statusEl) return;
    this.statusEl.hidden = !loading;
  }

  /**
   * 应用背景。
   * @param {string} value  CSS url(...) / 裸 URL / 渐变 / 空字符串
   * @param {number} opacity 0–1
   */
  async apply(value, opacity) {
    const source = BackgroundController.normalize(value);
    const requestId = ++this.token;

    // 默认背景：直接清空
    if (!source) {
      this.current = '';
      for (const layer of this.layers) {
        layer.style.backgroundImage = 'none';
        layer.style.opacity = '0';
      }
      this.onReady?.(null, '');
      return true;
    }

    // CSS 渐变无需网络请求
    if (/^(linear|radial)-gradient/i.test(source)) {
      this.paint(source, opacity);
      this.current = value;
      this.onReady?.(null, source);
      return true;
    }

    // 命中缓存：已经解码过，立即可用
    const cached = this.cache.get(source);
    if (cached?.complete && cached.naturalWidth > 0) {
      this.paint(`url("${source}")`, opacity);
      this.current = value;
      this.onReady?.(cached, source);
      return true;
    }

    this.setLoading(true);
    try {
      const img = await this.load(source);
      if (requestId !== this.token) return false; // 已有更新的请求
      this.cache.set(source, img);
      this.paint(`url("${source}")`, opacity);
      this.current = value;
      this.setLoading(false);
      this.onReady?.(img, source);
      return true;
    } catch (error) {
      if (requestId !== this.token) return false;
      this.setLoading(false);
      console.warn('[MindFlow] 背景图加载失败，已保留当前背景：', source, error);
      return false;
    }
  }

  /** 预加载图片（可并行调用，不切换当前背景） */
  preload(urls) {
    for (const url of urls) {
      const source = BackgroundController.normalize(url);
      if (!source || this.cache.has(source)) continue;
      const img = new Image();
      img.onload = () => this.cache.set(source, img);
      img.onerror = () => {}; // 静默失败，真正应用时再提示
      img.src = source;
    }
  }

  /** 加载单张图片并等待解码完成 */
  load(source) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      let timer;

      const cleanup = () => clearTimeout(timer);
      img.onload = () => {
        cleanup();
        // decode() 让像素真正就绪，避免切换瞬间卡顿
        if (img.decode) {
          img.decode().then(() => resolve(img)).catch(() => resolve(img));
        } else {
          resolve(img);
        }
      };
      img.onerror = () => {
        cleanup();
        reject(new Error('image load error'));
      };

      timer = setTimeout(() => {
        img.src = ''; // 中断请求
        cleanup();
        reject(new Error('image load timeout'));
      }, LOAD_TIMEOUT);

      img.src = source;
    });
  }

  /** 双层交叉淡入 */
  paint(cssValue, opacity) {
    const next = 1 - this.active;
    const incoming = this.layers[next];
    const outgoing = this.layers[this.active];

    incoming.style.backgroundImage = cssValue;
    incoming.style.opacity = '0';
    // 强制一次重排，确保 opacity:0 先生效再过渡
    void incoming.offsetWidth;
    incoming.style.opacity = String(opacity);
    outgoing.style.opacity = '0';
    this.active = next;
  }

  /** 仅更新不透明度，不重新加载 */
  setOpacity(opacity) {
    this.layers[this.active].style.opacity = String(opacity);
  }

  /** 当前显示的图片元素（供对比度算法采样） */
  getCurrentImage() {
    const source = BackgroundController.normalize(this.current);
    return this.cache.get(source) ?? null;
  }
}
