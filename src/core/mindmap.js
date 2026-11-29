/**
 * mindmap.js — 脑图数据模型
 *
 * 职责：维护节点树、增删改查、辐射状布局计算、序列化。
 * 不接触任何 DOM，方便单独测试与复用。
 */

import { PALETTE, SEED_DATA, DEFAULT_NODE_STYLE } from '../config.js';

let idCounter = 0;
const nextId = () => `n${++idCounter}`;

export class MindMap {
  constructor() {
    /** @type {Map<string, object>} */
    this.nodes = new Map();
    this.rootId = null;
    /** 跨分支联想线：[{ from, to, label }]，不参与树结构，只做视觉关联 */
    this.associations = [];
  }

  /* ----------------------------------------------------------
     基础查询
     ---------------------------------------------------------- */
  getNode(id) {
    return this.nodes.get(id) ?? null;
  }

  getChildren(id) {
    const result = [];
    for (const node of this.nodes.values()) {
      if (node.parentId === id) result.push(node);
    }
    return result;
  }

  getDescendants(id, out = []) {
    for (const child of this.getChildren(id)) {
      out.push(child);
      this.getDescendants(child.id, out);
    }
    return out;
  }

  /** 按文字找一级主枝（深潜脚本用文字做锚点，避免硬编码 id） */
  findBranch(text) {
    const root = this.getNode(this.rootId);
    if (!root) return null;
    return this.getChildren(root.id).find((node) => node.text === text) ?? null;
  }

  /** 整张图最深到第几层（根 = 0）。层级收起按它决定上限 */
  maxDepth() {
    let max = 0;
    for (const node of this.nodes.values()) max = Math.max(max, node.depth);
    return max;
  }

  /**
   * 可见的节点层级数（根算 1 层）：1 = 只有根，maxDepth+1 = 全部展开。
   * 与 maxDepth() 一起构成「收起至任意层级」的两个端点。
   */
  get maxLevel() {
    return this.maxDepth() + 1;
  }

  /** 子树叶子数；已收起的节点整体算 1 个叶子，布局据此收窄扇区 */
  countLeaves(node) {
    const kids = this.getChildren(node.id);
    if (kids.length === 0 || node.collapsed) return 1;
    return kids.reduce((sum, kid) => sum + this.countLeaves(kid), 0);
  }

  /** 节点当前是否可见：任一祖先被收起即隐藏（多级收起的基础判定） */
  isVisible(id) {
    let node = this.getNode(id);
    if (!node) return false;
    let cursor = node.parentId ? this.getNode(node.parentId) : null;
    while (cursor) {
      if (cursor.collapsed) return false;
      cursor = cursor.parentId ? this.getNode(cursor.parentId) : null;
    }
    return true;
  }

  /* ----------------------------------------------------------
     收起 / 展开（多级）
     ---------------------------------------------------------- */
  /** 收起或展开某节点的整棵子树；返回是否真的发生了变化 */
  setCollapsed(id, collapsed = true) {
    const node = this.getNode(id);
    if (!node || this.getChildren(id).length === 0) return false;
    if (node.collapsed === collapsed) return false;
    node.collapsed = collapsed;
    this.layout();
    return true;
  }

  toggleCollapsed(id) {
    const node = this.getNode(id);
    if (!node) return false;
    return this.setCollapsed(id, !node.collapsed);
  }

  /** 全部主枝一起收起 / 展开（根节点始终保留） */
  setBranchesCollapsed(collapsed) {
    let changed = false;
    for (const node of this.nodes.values()) {
      if (node.depth === 0) continue;
      if (this.getChildren(node.id).length === 0) continue;
      if (node.collapsed !== collapsed) changed = true;
      node.collapsed = collapsed;
    }
    if (changed) this.layout();
    return changed;
  }

  /** 只保留前 levels 层：1 = 仅根节点，2 = 根 + 主枝，3 = 全部展开 */
  setVisibleLevels(levels) {
    for (const node of this.nodes.values()) {
      const hasKids = this.getChildren(node.id).length > 0;
      node.collapsed = hasKids && node.depth >= levels - 1;
    }
    this.layout();
  }

  /* ----------------------------------------------------------
     创建 / 删除
     ---------------------------------------------------------- */
  createNode({ text = '新想法', parentId = null, x = 0, y = 0, accentIndex = 0, depth = 0, size = 1, style = null, dive = null } = {}) {
    const node = {
      id: nextId(),
      text,
      parentId,
      depth,
      accentIndex,
      // 物理状态
      x, y,           // 当前位置
      tx: x, ty: y,   // 目标位置（布局计算得到）
      vx: 0, vy: 0,   // 速度
      phase: Math.random() * Math.PI * 2, // 漂浮相位，避免同步
      angle: 0,                            // 布局方向，供子节点切线排布使用
      size,                                // 单节点缩放倍率（右下角手柄可调）
      focused: false,                      // 单击聚焦态：着色浓度提升且持续保留
      style: { ...DEFAULT_NODE_STYLE, ...(style ?? {}) }, // 每节点独立材质样式
      collapsed: false,
      // 深潜推演产物：{ step, label } —— step 用于角标序号，label 是层名
      dive,
      createdAt: performance.now(),
    };
    this.nodes.set(node.id, node);
    if (!this.rootId) this.rootId = node.id;
    return node;
  }

  /**
   * 给 parentId 添加子节点。若 parentId 为 null，则添加一个根节点。
   * extra: { size, style, dive } —— 深潜推演会在建节点的同时打上序号烙印。
   */
  addNode(parentId, text = '新想法', extra = {}) {
    const parent = parentId ? this.getNode(parentId) : null;
    if (parentId && !parent) return null;

    let accentIndex = 0;
    if (parent) {
      const siblings = this.getChildren(parentId);
      // 一级分支按兄弟序号分配颜色，更深层级继承父级颜色
      accentIndex = parent.depth === 0
        ? siblings.length % PALETTE.length
        : parent.accentIndex;
    }

    // 新节点先出现在父节点附近，随后由弹簧“长”到目标位置
    const node = this.createNode({
      text,
      parentId,
      accentIndex,
      depth: parent ? parent.depth + 1 : 0,
      x: parent ? parent.x : 0,
      y: parent ? parent.y : 0,
      size: extra.size ?? 1,
      style: extra.style ?? null,
      dive: extra.dive ?? null,
    });

    if (parent) parent.collapsed = false;
    this.layout();
    return node;
  }

  removeNode(id) {
    const node = this.getNode(id);
    if (!node || node.id === this.rootId) return [];

    const ids = [id, ...this.getDescendants(id).map((n) => n.id)];
    for (const target of ids) this.nodes.delete(target);
    // 连带清掉挂在这些节点上的联想线，避免留下悬空的虚线
    const doomed = new Set(ids);
    this.associations = this.associations.filter(
      (a) => !doomed.has(a.from) && !doomed.has(a.to)
    );
    this.layout();
    return ids;
  }

  /* ----------------------------------------------------------
     跨分支联想（不属于树结构，只是关系）
     ---------------------------------------------------------- */
  /** 在两个节点之间拉一条联想线；重复或非法时返回 null */
  addAssociation(fromId, toId, label = '', origin = null) {
    if (!fromId || !toId || fromId === toId) return null;
    if (!this.getNode(fromId) || !this.getNode(toId)) return null;
    const exists = this.associations.some(
      (a) => (a.from === fromId && a.to === toId) || (a.from === toId && a.to === fromId)
    );
    if (exists) return null;
    const item = { from: fromId, to: toId, label, origin };
    this.associations.push(item);
    return item;
  }

  /** 删除由某个推演节点牵出来的联想线（撤销那一步时用） */
  removeAssociationsBy(originId) {
    const before = this.associations.length;
    this.associations = this.associations.filter((a) => a.origin !== originId);
    return before !== this.associations.length;
  }

  updateText(id, text) {
    const node = this.getNode(id);
    if (!node) return;
    node.text = text.trim() || '未命名';
  }

  /* ----------------------------------------------------------
     辐射状布局
     ---------------------------------------------------------- */
  /**
   * 两级布局策略：
   *   一级分支 → 按“子树叶子数”分配椭圆圆周扇区，叶子多的分支占更宽角度；
   *   更深层   → 沿父节点外向的切线方向等距排布，避免兄弟节点互相挤压。
   * 只修改 tx / ty，不碰当前位置，弹簧会自然把节点送到新目标。
   */
  layout() {
    const root = this.getNode(this.rootId);
    if (!root) return;

    root.tx = 0;
    root.ty = 0;
    root.angle = -Math.PI / 2;

    const leafCount = (node) => this.countLeaves(node);

    // 一级分支：椭圆环
    const branches = root.collapsed ? [] : this.getChildren(root.id);
    if (branches.length) {
      // 分支多（≥6）时切线排布会让相邻分支的叶子互相压住，
      // 改用等角扇面：所有叶子均匀落在同一圈上，按父分支分组。
      if (branches.length >= 6) {
        this.layoutFan(branches);
        return;
      }

      const total = branches.reduce((sum, kid) => sum + leafCount(kid), 0);
      let cursor = -Math.PI / 2; // 从正上方开始顺时针
      for (const kid of branches) {
        const share = (Math.PI * 2) * (leafCount(kid) / total);
        const mid = cursor + share / 2;
        kid.angle = mid;
        kid.depth = 1;
        kid.tx = Math.cos(mid) * 320;
        kid.ty = Math.sin(mid) * 195;
        this.placeTangentially(kid);
        cursor += share;
      }
    }
  }

  /**
   * 等角扇面布局（分支 ≥6 时启用）
   * 叶子数决定整圈的角步长，叶子均分在半径 leafR 的圆上；
   * 每条分支落在自己那组叶子的中间角度，像一把打开的折扇。
   */
  layoutFan(branches) {
    // 收起的分支只算 1 个「叶子」，扇区随之收窄，其余分支自动补位
    const total = branches.reduce(
      (sum, branch) => sum + (branch.collapsed ? 1 : Math.max(1, this.getChildren(branch.id).length)),
      0
    );
    const step = (Math.PI * 2) / total;
    const branchRx = 360, branchRy = 240;
    const leafRx = 680, leafRy = 430;
    let cursor = -Math.PI / 2;

    for (const branch of branches) {
      const kids = branch.collapsed ? [] : this.getChildren(branch.id);
      const count = Math.max(1, kids.length);
      const mid = cursor + (step * (count - 1)) / 2;

      branch.angle = mid;
      branch.depth = 1;
      branch.tx = Math.cos(mid) * branchRx;
      branch.ty = Math.sin(mid) * branchRy;

      kids.forEach((kid, index) => {
        const angle = cursor + step * index;
        kid.angle = angle;
        kid.depth = 2;
        kid.tx = Math.cos(angle) * leafRx;
        kid.ty = Math.sin(angle) * leafRy;
        // 扇面只负责两级；叶子下面若继续长出节点，仍走切线排布
        this.placeTangentially(kid);
      });

      cursor += step * count;
    }
  }

  /* ----------------------------------------------------------
     预测新增子节点的落点（供推演的「候选落点」预演使用）
     ---------------------------------------------------------- */
  /**
   * 在不动任何状态的前提下，算出「再给 parentId 加一个孩子」会落在哪里。
   * 这里刻意复刻 layoutFan / placeTangentially 的算式：
   * 预演点必须与真实落点重合，否则虚线空圈就成了谎言。
   */
  predictChildSlot(parentId) {
    const parent = this.getNode(parentId);
    const root = this.getNode(this.rootId);
    if (!parent || !root || parent.depth === 0) return null;

    const kids = this.getChildren(parentId);

    // 情况一：一级分支 + 扇面布局（主枝 ≥ 6）—— 整圈重新分格，取最后那一格
    if (parent.depth === 1) {
      const branches = this.getChildren(root.id);
      if (branches.length >= 6) {
        const unitOf = (branch) =>
          branch.collapsed ? 1 : Math.max(1, this.getChildren(branch.id).length);
        const total = branches.reduce((sum, branch) => sum + unitOf(branch), 0) + 1;
        const step = (Math.PI * 2) / total;
        let before = 0;
        for (const branch of branches) {
          if (branch.id === parentId) break;
          before += unitOf(branch);
        }
        const index = before + kids.length;
        const angle = -Math.PI / 2 + step * index;
        return { x: Math.cos(angle) * 680, y: Math.sin(angle) * 430 };
      }
    }

    // 情况二：切线排布 —— 先按「多一个叶子」重算父枝自己的位置与角度，
    // 再加切向偏移（新节点序号 = kids.length，排列长度变成 kids.length + 1）
    let anchorX = parent.tx;
    let anchorY = parent.ty;
    let angle = parent.angle ?? 0;

    if (parent.depth === 1) {
      const branches = this.getChildren(root.id);
      const leavesOf = (branch) =>
        branch.id === parentId ? this.countLeaves(branch) + 1 : this.countLeaves(branch);
      const total = branches.reduce((sum, branch) => sum + leavesOf(branch), 0) || 1;
      let cursor = -Math.PI / 2;
      for (const branch of branches) {
        const share = (Math.PI * 2) * (leavesOf(branch) / total);
        if (branch.id === parentId) {
          angle = cursor + share / 2;
          anchorX = Math.cos(angle) * 320;
          anchorY = Math.sin(angle) * 195;
          break;
        }
        cursor += share;
      }
    }

    const isDeep = parent.depth >= 2;
    const radius = isDeep ? { x: 190, y: 108 } : { x: 215, y: 122 };
    const spacing = isDeep ? 128 : 155;
    let tangentX = -radius.x * Math.sin(angle);
    let tangentY = radius.y * Math.cos(angle);
    const length = Math.hypot(tangentX, tangentY) || 1;
    tangentX /= length;
    tangentY /= length;

    const offset = (kids.length - kids.length / 2) * spacing;
    return {
      x: anchorX + Math.cos(angle) * radius.x + tangentX * offset,
      y: anchorY + Math.sin(angle) * radius.y + tangentY * offset,
    };
  }

  /** 沿父节点外向切线等距排布子节点，并递归处理更深层级 */  placeTangentially(parent) {
    const kids = parent.collapsed ? [] : this.getChildren(parent.id);
    if (!kids.length) return;

    const isDeep = parent.depth >= 2;
    const radius = isDeep ? { x: 190, y: 108 } : { x: 215, y: 122 };
    const angle = parent.angle;
    const spacing = isDeep ? 128 : 155;

    // 椭圆切线（单位向量），让兄弟节点沿“垂直于射线”的方向散开
    let tangentX = -radius.x * Math.sin(angle);
    let tangentY = radius.y * Math.cos(angle);
    const length = Math.hypot(tangentX, tangentY) || 1;
    tangentX /= length;
    tangentY /= length;

    kids.forEach((kid, index) => {
      const offset = (index - (kids.length - 1) / 2) * spacing;
      kid.angle = angle;
      kid.depth = parent.depth + 1;
      kid.tx = parent.tx + Math.cos(angle) * radius.x + tangentX * offset;
      kid.ty = parent.ty + Math.sin(angle) * radius.y + tangentY * offset;
      this.placeTangentially(kid);
    });
  }

  /* ----------------------------------------------------------
     序列化
     ---------------------------------------------------------- */
  toJSON() {
    return {
      version: 1,
      rootId: this.rootId,
      nodes: [...this.nodes.values()].map((n) => ({
        id: n.id,
        text: n.text,
        parentId: n.parentId,
        accentIndex: n.accentIndex,
        depth: n.depth,
        size: n.size,
        focused: n.focused,
        collapsed: n.collapsed,
        dive: n.dive ?? null,
        style: n.style,
        x: Math.round(n.x),
        y: Math.round(n.y),
      })),
      associations: this.associations.map((a) => ({ ...a })),
    };
  }

  static fromJSON(data) {
    const map = new MindMap();
    if (!data || !Array.isArray(data.nodes)) return map;

    for (const raw of data.nodes) {
      map.nodes.set(raw.id, {
        id: raw.id,
        text: raw.text,
        parentId: raw.parentId,
        accentIndex: raw.accentIndex ?? 0,
        depth: raw.depth ?? 0,
        size: raw.size ?? 1,
        focused: raw.focused ?? false,
        style: { ...DEFAULT_NODE_STYLE, ...(raw.style ?? {}) },
        x: raw.x ?? 0,
        y: raw.y ?? 0,
        tx: raw.x ?? 0,
        ty: raw.y ?? 0,
        vx: 0,
        vy: 0,
        phase: Math.random() * Math.PI * 2,
        angle: 0,
        collapsed: raw.collapsed ?? false,
        dive: raw.dive ?? null,
        createdAt: performance.now() - 1000,
      });
    }
    map.rootId = data.rootId ?? data.nodes[0]?.id ?? null;
    map.associations = Array.isArray(data.associations)
      ? data.associations.filter((a) => map.nodes.has(a.from) && map.nodes.has(a.to))
      : [];
    map.layout();
    return map;
  }

  /* ----------------------------------------------------------
     演示数据
     ---------------------------------------------------------- */
  static seed(data = SEED_DATA) {
    const map = new MindMap();
    const root = map.createNode({
      text: data.root,
      accentIndex: 0,
      x: 0,
      y: 0,
    });

    data.branches.forEach((branch, index) => {
      const parent = map.createNode({
        text: branch.text,
        parentId: root.id,
        accentIndex: index % PALETTE.length,
        depth: 1,
      });
      branch.children.forEach((label) => {
        map.createNode({
          text: label,
          parentId: parent.id,
          accentIndex: parent.accentIndex,
          depth: 2,
        });
      });
    });

    map.layout();
    // 让初始状态直接到位，避免开场所有节点从原点炸开
    for (const node of map.nodes.values()) {
      node.x = node.tx;
      node.y = node.ty;
    }
    return map;
  }
}
