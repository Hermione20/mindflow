/**
 * dive.js — 深潜推演的文案模板（这里只有「话」，没有「图」）
 *
 * 为什么不再写死主题：市面上任何一张脑图、任何一个节点都该能被深潜。
 * 所以每一句都由「通用句式 + 当前节点的上下文」拼出来，换主题、换成你自己的
 * 脑图，都不用改代码。素材全部来自图本身，深潜才具备可迁移性。
 *
 * 上下文 ctx 由 core/divePlan.js 现算：
 *   { text, parent, siblings[], children[], branches[], others[], depth }
 *     text      入口节点的文字
 *     parent    父节点文字（根节点没有）
 *     siblings  同级的其他节点文字
 *     children  它自己下挂的分支文字
 *     branches  图上**其他**一级主枝的文字（关联层就靠它们牵线）
 *     others    图上其余节点的文字（找不到主枝时的替代素材）
 *
 * 改文案只改这个文件，别在这里碰 DOM 或模型。
 */

/** 图上节点文字可能很长，长进选项里就截断 */
const short = (text, max = 8) => {
  const value = String(text ?? '').trim();
  return value.length > max ? `${value.slice(0, max)}…` : value;
};

/** 稳定的字符串哈希：同一节点每次拿到的迁移选项顺序一致，不同节点略有不同 */
const hash = (text) => {
  let value = 0;
  for (let i = 0; i < text.length; i += 1) value = (value * 31 + text.charCodeAt(i)) % 100000;
  return value;
};

/**
 * 五层认知阶梯 —— 深潜的方法论内核，顺序不可换。
 * 先给身体经验，再拆因果，再用反例校准边界，再横向连线，最后落到自己的场景。
 */
export const LAYER_LADDER = [
  {
    key: 'intuition',
    label: '直觉',
    en: 'INTUITION',
    intent: '先用一个熟悉的经验给它落地',
  },
  {
    key: 'mechanism',
    label: '机制',
    en: 'MECHANISM',
    intent: '拆开它：谁下令、谁执行、中间隔几步',
  },
  {
    key: 'boundary',
    label: '边界',
    en: 'BOUNDARY',
    intent: '找一个反例，看它什么时候不成立',
  },
  {
    key: 'association',
    label: '关联',
    en: 'ASSOCIATION',
    intent: '和旁边的概念牵上手，知识才成网',
  },
  {
    key: 'transfer',
    label: '迁移',
    en: 'TRANSFER',
    intent: '搬进你自己的场景，才算真的懂',
  },
];

export const DIVE_COPY = {
  lead: '图上任意一个节点都能当入口 —— 从下面挑，或者直接点图上那一个。五层问题一层比一层深，每答一层，图上就长出一块你自己的砖。',

  railIdle: '选一个入口 · 共 5 层',

  /** 自己写一句：给「图上的素材不够用」留的那个出口 */
  freeText: {
    label: '自己写一句',
    placeholder: '用你自己的话说……',
    insight: '你自己的话是最强的锚。能用自己的词换掉原来的词，说明它已经进了你的语言。',
  },

  /** 入口卡副标题：告诉用户这个入口有多少可拆的东西 */
  targetNote: (ctx) => {
    const kids = ctx.children.length;
    const total = kids + ctx.siblings.length;
    if (!total) return '孤零零一个节点，正好从头拆';
    if (!kids) return `${ctx.siblings.length} 个同级参照 · 还没有下级`;
    return `${kids} 条下级 · ${ctx.siblings.length} 个同级参照`;
  },

  prompt: {
    intuition: (ctx) => `用一个你熟悉的经验解释「${ctx.text}」，你会拿什么打比方？`,
    mechanism: (ctx) => `把「${ctx.text}」拆开：从起因到结果，中间隔了几步？`,
    boundary: (ctx) => `「${ctx.text}」在什么情况下不成立？`,
    association: (ctx) => `「${ctx.text}」和图上哪一条别的主枝牵得上手？`,
    transfer: (ctx) => `把「${ctx.text}」搬进你自己的事里，最先会在哪用到？`,
  },

  /**
   * 每层的候选措辞。
   * 不是「对错选项」，而是三种不同的理解角度 —— 选哪个都会在图上长出一个节点，
   * 所以它们必须都是真话。素材不够时退回到「动作」而不是「断言」。
   */
  options: {
    intuition: (ctx) => {
      const out = [];
      const [sib0, sib1] = ctx.siblings;

      if (sib0) {
        out.push({
          label: `它和「${sib0}」是同一类东西`,
          node: `像「${short(sib0)}」`,
          insight: `并排放，你就在分类。同类共享同一个使用场景 —— 一个出问题，另一个往往也跑不掉。`,
        });
      }
      if (ctx.parent) {
        out.push({
          label: `它是「${ctx.parent}」里的一环`,
          node: `在「${short(ctx.parent)}」之下`,
          insight: `它存在的理由藏在「${ctx.parent}」里。先记住它服务谁，比记住它是什么更耐用。`,
        });
      }
      if (sib1 || ctx.branches[0]) {
        const contrast = sib1 ?? ctx.branches[0];
        out.push({
          label: `它和「${contrast}」是两条不同的路子`,
          node: `对照「${short(contrast)}」`,
          insight: `找一个不像的对照，比找一个像的更能看清轮廓：差别在哪里，定义就在哪里。`,
        });
      }
      // 根节点是一类东西的合集：没有父也没有同级，改用「它由什么组成」
      if (!ctx.parent && !ctx.siblings.length && ctx.children.length) {
        out.unshift({
          label: `它由「${ctx.children[0]}」「${ctx.children[1] ?? '…'}」这些组成`,
          node: `${ctx.children.length} 块的合集`,
          insight: `碰到一个装着一堆东西的名字，先别急着定义它 —— 先看它装了什么。构成的清单本身就是它的边界。`,
        });
      }
      if (out.length < 2) {
        out.push({
          label: '把名词换成动词试试：它在做什么？',
          node: '是个过程',
          insight: `把名词换成动词试试。能说出它做了什么，它就不再是一个需要背的词。`,
        });
      }
      return out.slice(0, 3);
    },

    mechanism: (ctx) => {
      const out = [];
      const [kid0, kid1] = ctx.children;

      if (kid0 && kid1) {
        out.push({
          label: `先「${kid0}」，再「${kid1}」`,
          node: `先 ${short(kid0)}`,
          insight: `你在排序，而不只是罗列。第一步决定了后面所有步的可能空间 —— 顺序错了，每步都对也白搭。`,
        });
      }
      if (kid0) {
        out.push({
          label: `关键在「${kid0}」这一步`,
          node: `命门：${short(kid0)}`,
          insight: `一条链上通常只有一两步是命门。改它，其它都跟着变；改别处，只是装饰。`,
        });
      }
      if (ctx.parent) {
        out.push({
          label: `它由「${ctx.parent}」触发`,
          node: `由「${short(ctx.parent)}」触发`,
          insight: `往上问一层常常比往下拆更有用：很多「怎么办」的答案，藏在「谁先动的手」。`,
        });
      }
      if (out.length < 2) {
        out.push({
          label: '分三段：触发 → 传导 → 结果',
          node: '触发·传导·结果',
          insight: '三段式是最小可用的因果模板。能塞进这三格，就已经能讲清楚了。',
        });
      }
      return out.slice(0, 3);
    },

    boundary: (ctx) => {
      const out = [];
      // 直觉层已经用过第一个同级了，这里换一个，别让同一张脸出现三次
      const sib = ctx.siblings[1] ?? ctx.siblings[0];

      if (sib) {
        out.push({
          label: `和「${sib}」比，它差在哪一点`,
          node: `≠ ${short(sib)}`,
          insight: `反例不必来自远处。最像它的东西做不到的事，往往就是它的边界 —— 越像，越锋利。`,
        });
      }
      if (ctx.branches[0] && ctx.depth > 0) {
        out.push({
          label: `它管不到「${ctx.branches[0]}」那一块`,
          node: `不覆盖 ${short(ctx.branches[0])}`,
          insight: '知道它不管什么，才知道什么时候该换工具。边界是说明书的第一页。',
        });
      }
      out.push({
        label: '把它推到极端，看什么时候崩',
        node: '极端处崩塌',
        insight: '量级放大十倍、时间拉长十年，很多「总是成立」的说法就露馅了。极端是免费的实验场。',
      });
      if (out.length < 2) {
        out.push({
          label: '找一个它不擅长的情况',
          node: '有不擅长的',
          insight: '任何有用的东西都有不擅长的地方。找不到，说明你还没真的用过它。',
        });
      }
      return out.slice(0, 3);
    },

    association: (ctx) => {
      if (ctx.branches.length) {
        // 从哪个主枝开始牵线，按入口文字错开：不同主题看到的第一条不一样
        const start = hash(String(ctx.text ?? '')) % ctx.branches.length;
        const ring = [...ctx.branches.slice(start), ...ctx.branches.slice(0, start)];
        return ring.slice(0, 3).map((branch) => ({
          label: `它和「${branch}」有关`,
          node: `→ ${short(branch)}`,
          link: branch,
          insight: `单点知识不成网。这条线是你以后能回来检索的入口 —— 忘了「${short(ctx.text)}」，就从「${branch}」走回来。`,
        }));
      }
      // 只有一条主枝时，退回到枝内的横向连接（不画线，因为没有别的主枝可连）
      const [o0, o1] = ctx.others;
      const out = [];
      if (o0) {
        out.push({
          label: `它和「${o0}」是一根绳上的`,
          node: `连着 ${short(o0)}`,
          insight: '同一张图里离得远的两个点，往往共用同一个前提。找到它，两个点一起收下。',
        });
      }
      if (o1) {
        out.push({
          label: `它和「${o1}」互相牵制`,
          node: `牵制 ${short(o1)}`,
          insight: '互相牵制比并列更值得记：一边动，另一边必然跟着动 —— 这就是可以预测的地方。',
        });
      }
      if (!out.length) {
        out.push({
          label: '先把这条枝内部串成一条链',
          node: '枝内成链',
          insight: '图还很单薄时，先纵向串起来。链有了，横向的连接才有地方长。',
        });
      }
      return out;
    },

    transfer: (ctx) => {
      // 四个通用落点，按节点文字错开起点 —— 不同主题不至于每次看到同样的三条
      const pool = [
        {
          label: '做决定前，先看它在不在',
          node: '决策检查项',
          insight: `把概念变成一句提问，它才能被用。拍板前问一句「这件事里，「${short(ctx.text)}」在哪个位置」。`,
        },
        {
          label: '讲给别人听，看他能不能复述',
          node: '讲给人听',
          insight: '讲不清楚通常是没想清楚，不是嘴笨。让对方复述，你立刻听出自己哪一步跳过了。',
        },
        {
          label: '出问题时，用它反推是哪一环坏了',
          node: '排错用',
          insight: '会正向讲，还要会反向查。从结果倒着走一遍，你才算掌握每一环。',
        },
        {
          label: '用一句话写下来，不靠图也能说',
          node: '一句话版本',
          insight: '图是脚手架，句子才是成品。能脱稿说成一句，它才真进了你的语言。',
        },
      ];
      const start = hash(String(ctx.text ?? '')) % pool.length;
      return [0, 1, 2].map((offset) => pool[(start + offset) % pool.length]);
    },
  },

  /** 收束句：不依赖具体答案，只描述「你刚才做了什么」 */
  closing: (ctx) =>
    `「${ctx.text}」不再是一句印象：它有因果、有边界、也有一条能用的线。下次遇到它，你是「能推」，不是「记得」。`,

  /** 图太空、连素材都没有时的兜底提示 */
  emptyTip: '这张图还很单薄：先给它加两三个分支，深潜才有可拆的东西。',
};
