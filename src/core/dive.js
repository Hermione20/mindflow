/**
 * dive.js — 深潜推演的纯状态机
 *
 * 只维护「走到哪一层、答了什么」，不碰 DOM，也不碰脑图模型：
 * 每一次作答会把 nodeId 记在 answers 里，撤销时由调用方按 nodeId 删除节点。
 *
 * 计划（plan）由 core/divePlan.js 从当前图面现算，所以这里不认识任何主题：
 * 换一张图、换一个节点，只要能给出 plan，状态机就照跑。
 *
 * 阶段流转：
 *   intro  ──begin(plan)──▶  ask ⇄ reveal ──advance()──▶ ask … ──▶ done
 *                              ▲                                   │
 *                              └──────────── undo() ◀──────────────┘
 */

export class DiveSession {
  constructor() {
    /** @type {null | {id:string,label:string,hook:string,closing:string,layers:Array}} */
    this.plan = null;
    this.step = 0;
    this.phase = 'intro'; // intro | ask | reveal | done
    /** @type {{step:number, optionIndex:number, nodeId:string, label:string, insight:string}[]} */
    this.answers = [];
    this.reviewAt = null; // 回看某一层时非空，仅用于展示
  }

  get target() {
    return this.plan;
  }

  get total() {
    return this.plan?.layers.length ?? 0;
  }

  get layers() {
    return this.plan?.layers ?? [];
  }

  /** 当前要展示的那一层（回看时优先展示回看目标） */
  get layer() {
    const index = this.reviewAt ?? this.step;
    return this.layers[index] ?? null;
  }

  get layerIndex() {
    return this.reviewAt ?? this.step;
  }

  get answered() {
    return this.answers.length;
  }

  /** 某一层的作答记录 */
  answerAt(step) {
    return this.answers.find((a) => a.step === step) ?? null;
  }

  /** 选定入口，进入第一问 */
  begin(plan) {
    this.plan = plan;
    this.step = 0;
    this.phase = 'ask';
    this.answers = [];
    this.reviewAt = null;
  }

  /**
   * 记录一次作答（节点已由调用方创建，这里只存引用）。
   * snapshot 存下当时的措辞与洞察 —— 自己写一句时它没有 options 下标可查。
   */
  answer(optionIndex, nodeId, snapshot = null) {
    const option = snapshot ?? this.layers[this.step]?.options[optionIndex] ?? null;
    const record = {
      step: this.step,
      optionIndex,
      nodeId,
      label: option?.label ?? '',
      insight: option?.insight ?? '',
    };
    const existing = this.answerAt(this.step);
    if (existing) Object.assign(existing, record);
    else {
      this.answers.push(record);
      this.answers.sort((a, b) => a.step - b.step);
    }
    this.phase = 'reveal';
    this.reviewAt = null;
  }

  /** 进入下一问；最后一层答完则收束 */
  advance() {
    this.reviewAt = null;
    if (this.step >= this.total - 1) {
      this.phase = 'done';
      return 'done';
    }
    this.step += 1;
    this.phase = 'ask';
    return 'ask';
  }

  /**
   * 撤销最后一个已答的步骤：返回需要从脑图上删除的节点 id。
   * 状态回到该步的提问态，用户可以重新选。
   */
  undo() {
    if (!this.answers.length) return null;
    const last = this.answers[this.answers.length - 1];
    this.answers.pop();
    this.step = last.step;
    this.phase = 'ask';
    this.reviewAt = null;
    return last.nodeId ?? null;
  }

  /** 回看某一层已完成的作答 */
  review(step) {
    if (!this.answerAt(step)) return false;
    this.reviewAt = step;
    return true;
  }

  clearReview() {
    this.reviewAt = null;
  }

  /** 回到开场，重新选入口 */
  reset() {
    this.plan = null;
    this.step = 0;
    this.phase = 'intro';
    this.answers = [];
    this.reviewAt = null;
  }

  /** 收束时用的路径摘要 */
  summary() {
    return this.answers.map((answer) => {
      const layerDef = this.layers[answer.step];
      const option = layerDef?.options[answer.optionIndex];
      return {
        step: answer.step + 1,
        layerLabel: layerDef?.label ?? '',
        prompt: layerDef?.prompt ?? '',
        label: answer.label || option?.label || '',
        insight: answer.insight || option?.insight || '',
        nodeId: answer.nodeId,
      };
    });
  }

  /** 收束时的一段可复制的纯文本 */
  toText() {
    const head = `深潜 · ${this.plan?.label ?? ''} —— 五层推演`;
    const lines = this.summary().map(
      (item) => `第 ${item.step} 步 · ${item.layerLabel}：${item.label}\n    ${item.insight}`
    );
    return [head, '', ...lines, '', this.plan?.closing ?? ''].join('\n');
  }
}

/** 选项在脑图上对应的短标签 */
export const optionNodeText = (option) => option?.node ?? option?.label ?? '';

/** 已答步骤的节点 id 列表（按作答顺序），用于绘制推导轨迹 */
export const trailIds = (session) =>
  session.answers.map((a) => a.nodeId).filter(Boolean);
