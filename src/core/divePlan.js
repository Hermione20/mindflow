/**
 * divePlan.js — 从「当前这张图」现算一次深潜要用的一切
 *
 * 这一层是深潜具备可迁移性的关键：不再有写死的主题脚本，五层提问的素材
 * 全部来自节点在图里的真实位置（父级、同级、下级、其他主枝）。
 * 于是换一张脑图、换一个主题，甚至用户自己随手画的图，都能立刻深潜。
 *
 * 只读模型，不改模型；生成结果是一次性的快照（plan），本次推演期间不变。
 */

import { LAYER_LADDER, DIVE_COPY } from '../data/dive.js';

const dedupe = (list) => [...new Set(list.filter((text) => !!text))];

/** 往上走到它所属的一级主枝（自身就是主枝时返回自己） */
const ancestorBranch = (map, node) => {
  let cursor = node;
  while (cursor && cursor.depth > 1) cursor = map.getNode(cursor.parentId);
  return cursor && cursor.depth === 1 ? cursor : null;
};

/**
 * 一个节点在图里的全部上下文。
 * 这是「素材」而不是「答案」—— 文案模板负责把素材说成人话。
 */
export function diveContext(map, nodeId) {
  const node = map.getNode(nodeId);
  if (!node) return null;

  const root = map.getNode(map.rootId);
  const parent = node.parentId ? map.getNode(node.parentId) : null;
  const children = map.getChildren(node.id).map((n) => n.text);
  const siblings = parent
    ? map.getChildren(parent.id).filter((n) => n.id !== node.id).map((n) => n.text)
    : [];

  const branch = ancestorBranch(map, node);
  const branchNodes = root ? map.getChildren(root.id) : [];
  // 关联层要牵的线：图上**其他**主枝（不能牵回自己这条）
  const branches = branchNodes
    .filter((b) => b.id !== branch?.id)
    .map((b) => b.text);

  // 其余节点：主枝素材不够时的替代参照，先近后远、先粗后细
  const skip = new Set([
    node.id,
    parent?.id,
    branch?.id,
    root?.id,
    ...branchNodes.map((b) => b.id),
    ...(parent ? map.getChildren(parent.id).map((n) => n.id) : []),
  ]);
  const others = [...map.nodes.values()]
    .filter((n) => n.depth > 0 && !skip.has(n.id))
    .sort((a, b) => a.depth - b.depth || map.getChildren(b.id).length - map.getChildren(a.id).length)
    .map((n) => n.text);

  return {
    id: node.id,
    text: node.text,
    depth: node.depth,
    parent: parent?.text ?? '',
    children: dedupe(children),
    siblings: dedupe(siblings),
    branches: dedupe(branches),
    others: dedupe(others).slice(0, 12),
  };
}

/**
 * 开场候选：一级主枝里「有下级」的优先（拆起来有料），当前选中的节点置顶。
 * 它们只是捷径 —— 任何一个节点都能被选中当入口。
 */
export function diveCandidates(map, { selectedId = null, limit = 5 } = {}) {
  const root = map.getNode(map.rootId);
  if (!root) return [];

  const pool = map.getChildren(root.id).map((branch) => {
    const ctx = diveContext(map, branch.id);
    return {
      id: branch.id,
      label: branch.text,
      note: DIVE_COPY.targetNote(ctx),
      weight: ctx.children.length,
    };
  });
  pool.sort((a, b) => b.weight - a.weight);

  const list = pool.slice(0, limit);
  const selected = selectedId ? map.getNode(selectedId) : null;
  if (selected && selected.id !== root.id) {
    const index = list.findIndex((item) => item.id === selected.id);
    if (index > 0) {
      const [item] = list.splice(index, 1);
      list.unshift(item);
    } else if (index === -1) {
      list.unshift({
        id: selected.id,
        label: selected.text,
        note: '当前选中 · 从这里开始',
        weight: 99,
      });
    }
  }
  return list.slice(0, limit);
}

/**
 * 为一个节点生成完整的五层计划。
 * 每次 begin 都重新算 —— 图上加了新分支，下一次深潜的素材就跟着变。
 */
export function buildDivePlan(map, nodeId) {
  const ctx = diveContext(map, nodeId);
  if (!ctx) return null;

  const layers = LAYER_LADDER.map((meta) => {
    const build = DIVE_COPY.options[meta.key];
    return {
      key: meta.key,
      label: meta.label,
      en: meta.en,
      intent: meta.intent,
      prompt: DIVE_COPY.prompt[meta.key](ctx),
      options: (build?.(ctx) ?? []).filter((option) => option && option.label),
    };
  });

  return {
    id: ctx.id,
    label: ctx.text,
    hook: DIVE_COPY.targetNote(ctx),
    closing: DIVE_COPY.closing(ctx),
    layers,
  };
}
