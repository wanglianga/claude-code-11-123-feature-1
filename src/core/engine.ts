// 故事运行引擎：条件按旧状态判断，效果通过全部校验后原子应用。
// 支线调用（call）压入返回栈帧并建立本次调用的局部变量；return 弹栈回到“本次调用处”；
// finish 明确结束整篇。任何一步失败都不会产生部分效果——不会“扣一半物品”，也不会“先扣道具再报深度错误”。

import { isConditionMet, conditionToText, type ConditionContext } from './condition';
import type {
  Choice,
  ChoiceAvailability,
  Effect,
  ItemDef,
  LocalVarDef,
  PlayStep,
  Scene,
  StoryProject,
  StoryState,
  SubroutineDef,
} from './types';

export class ChoiceApplicationError extends Error {}

/** 作品声明的最低调用深度保证：作者把 maxCallDepth 调到更低也会被校验拒绝 */
export const MIN_SUPPORTED_CALL_DEPTH = 8;

export function buildContext(
  project: StoryProject,
  state?: StoryState,
): ConditionContext {
  const itemDefs = new Map<string, ItemDef>();
  project.items.forEach((item) => itemDefs.set(item.id, item));
  const frame = state && state.callStack.length > 0 ? state.callStack[state.callStack.length - 1] : null;
  const sub = frame ? project.subroutines.find((s) => s.id === frame.subroutineId) ?? null : null;
  const localDefs = sub ? new Map(sub.locals.map((v) => [v.id, v])) : null;
  return {
    itemDefs,
    declaredFlags: new Set(project.flags.map((f) => f.id)),
    localDefs,
    locals: frame ? frame.locals : null,
  };
}

export function itemName(project: StoryProject, itemId: string): string {
  return project.items.find((i) => i.id === itemId)?.name ?? itemId;
}

export function flagName(project: StoryProject, flagId: string): string {
  return project.flags.find((f) => f.id === flagId)?.name ?? flagId;
}

export function localName(sub: SubroutineDef | null, varId: string): string {
  return sub?.locals.find((v) => v.id === varId)?.name ?? varId;
}

export function getScene(project: StoryProject, sceneId: string): Scene | undefined {
  return project.scenes.find((s) => s.id === sceneId);
}

export function getSubroutine(project: StoryProject, id: string): SubroutineDef | undefined {
  return project.subroutines.find((s) => s.id === id);
}

/** 当前调用栈顶所属支线；主线（无调用）返回 null */
export function currentSubroutineId(state: StoryState): string | null {
  return state.callStack.length > 0 ? state.callStack[state.callStack.length - 1].subroutineId : null;
}

export function currentSubroutine(project: StoryProject, state: StoryState): SubroutineDef | null {
  const id = currentSubroutineId(state);
  if (!id) return null;
  return project.subroutines.find((s) => s.id === id) ?? null;
}

/** 当前场景归属的支线（以场景声明为准，与栈顶应一致） */
export function sceneSubroutine(project: StoryProject, scene: Scene): SubroutineDef | null {
  if (!scene.subroutineId) return null;
  return project.subroutines.find((s) => s.id === scene.subroutineId) ?? null;
}

/** 从工程声明构造完整初态：主线、空调用栈 */
export function initialState(project: StoryProject): StoryState {
  const inventory: Record<string, number> = {};
  project.items.forEach((item) => {
    inventory[item.id] = project.initialInventory[item.id] ?? 0;
  });
  return {
    sceneId: project.startSceneId ?? '',
    flags: [...project.initialFlags],
    inventory,
    callStack: [],
  };
}

/** 当前调用深度 = 调用栈帧数；主线为 0 */
export function callDepth(state: StoryState): number {
  return state.callStack.length;
}

/** 该调用选择在当前状态执行后会不会超过作品声明的最大调用深度 */
export function wouldExceedDepth(project: StoryProject, state: StoryState): boolean {
  return state.callStack.length >= project.maxCallDepth;
}

/**
 * 当前场景下每个选择的可用性与禁用原因。
 * 结局场景返回空列表。条件不成立、调用目标缺失、调用将超深度都会被禁用并解释。
 */
export function describeChoices(
  project: StoryProject,
  state: StoryState,
  ctx: ConditionContext = buildContext(project, state),
): ChoiceAvailability[] {
  const scene = getScene(project, state.sceneId);
  if (!scene || scene.ending) return [];
  return scene.choices.map((choice) => {
    if (!isConditionMet(choice.condition, state, ctx)) {
      return { choice, available: false, reason: '选项条件在当前状态下不成立' };
    }
    if (choice.kind === 'call') {
      const sub = getSubroutine(project, choice.target);
      if (!sub) {
        return { choice, available: false, reason: `调用目标支线不存在：${choice.target}` };
      }
      if (wouldExceedDepth(project, state)) {
        return {
          choice,
          available: false,
          reason: `调用将超过最大调用深度 ${project.maxCallDepth}（当前已在第 ${state.callStack.length} 层）`,
        };
      }
    }
    if (choice.kind === 'return' && state.callStack.length === 0) {
      return { choice, available: false, reason: '返回栈为空：没有正在进行的支线调用，不能返回' };
    }
    return { choice, available: true, reason: null };
  });
}

/** 当前场景下玩家真正可见可点的选项；结局场景返回空列表 */
export function availableChoices(
  project: StoryProject,
  state: StoryState,
  ctx: ConditionContext = buildContext(project, state),
): Choice[] {
  return describeChoices(project, state, ctx)
    .filter((a) => a.available)
    .map((a) => a.choice);
}

function integerDelta(value: number): boolean {
  return Number.isInteger(value);
}

/** 把效果渲染成中文摘要，用于回放与存档；sub 非空时附带局部变量变化 */
export function effectToTexts(
  project: StoryProject,
  effect: Effect,
  sub: SubroutineDef | null = null,
): string[] {
  const texts: string[] = [];
  const merged = new Map<string, number>();
  effect.itemOps.forEach((op) => {
    if (!integerDelta(op.delta)) return;
    merged.set(op.item, (merged.get(op.item) ?? 0) + op.delta);
  });
  merged.forEach((delta, itemId) => {
    const name = itemName(project, itemId);
    if (delta > 0) texts.push(`获得 ${name} ×${delta}`);
    else texts.push(`失去 ${name} ×${Math.abs(delta)}`);
  });
  effect.setFlags.forEach((f) => texts.push(`标记置真：${flagName(project, f)}`));
  effect.clearFlags.forEach((f) => texts.push(`标记置假：${flagName(project, f)}`));

  if (sub) {
    const intMerged = new Map<string, number>();
    const boolWrites = new Map<string, boolean>();
    for (const op of effect.localOps) {
      const def = sub.locals.find((v) => v.id === op.var);
      if (!def) continue;
      if (def.type === 'int' && typeof op.value === 'number') {
        intMerged.set(op.var, (intMerged.get(op.var) ?? 0) + op.value);
      } else if (def.type === 'bool' && typeof op.value === 'boolean') {
        boolWrites.set(op.var, op.value);
      }
    }
    intMerged.forEach((delta, varId) => {
      const name = localName(sub, varId);
      if (delta > 0) texts.push(`局部 ${name} +${delta}`);
      else if (delta < 0) texts.push(`局部 ${name} ${delta}`);
    });
    boolWrites.forEach((value, varId) => {
      texts.push(`局部 ${localName(sub, varId)} ${value ? '置真' : '置假'}`);
    });
  }
  return texts;
}

export interface ApplyResult {
  state: StoryState;
  step: PlayStep;
}

interface ValidatedEffect {
  nextInventory: Record<string, number>;
  nextFlags: string[];
  nextLocals: Record<string, number | boolean> | null;
}

/**
 * 校验并计算效果的下一步全局背包/标记与当前帧局部变量；任何非法项都抛错且不修改入参。
 */
function validateAndComputeEffect(
  project: StoryProject,
  state: StoryState,
  effect: Effect,
  ctx: ConditionContext,
  sub: SubroutineDef | null,
): ValidatedEffect {
  // 标记冲突先判（同次选择要求同时置真与置假 → 拒绝）
  const conflict = effect.setFlags.find((f) => effect.clearFlags.includes(f));
  if (conflict) {
    throw new ChoiceApplicationError(`标记「${flagName(project, conflict)}」被同次选择同时置真与置假`);
  }
  effect.setFlags.forEach((f) => {
    if (!ctx.declaredFlags.has(f)) throw new ChoiceApplicationError(`效果引用了未声明标记：${f}`);
  });
  effect.clearFlags.forEach((f) => {
    if (!ctx.declaredFlags.has(f)) throw new ChoiceApplicationError(`效果引用了未声明标记：${f}`);
  });

  // 全局物品：同物品增减先合计，再统一核范围
  const merged = new Map<string, number>();
  for (const op of effect.itemOps) {
    if (!integerDelta(op.delta)) {
      throw new ChoiceApplicationError(`物品变化量必须是整数：${op.item} -> ${op.delta}`);
    }
    if (!ctx.itemDefs.has(op.item)) {
      throw new ChoiceApplicationError(`效果引用了未声明物品：${op.item}`);
    }
    merged.set(op.item, (merged.get(op.item) ?? 0) + op.delta);
  }
  const nextInventory: Record<string, number> = { ...state.inventory };
  for (const [itemId, delta] of merged) {
    const def = ctx.itemDefs.get(itemId)!;
    const current = state.inventory[itemId] ?? 0;
    const next = current + delta;
    if (next < 0) {
      throw new ChoiceApplicationError(`物品「${def.name}」将变为 ${next}，不能低于 0`);
    }
    if (next > def.max) {
      throw new ChoiceApplicationError(`物品「${def.name}」将变为 ${next}，超过上限 ${def.max}`);
    }
    nextInventory[itemId] = next;
  }

  const flagSet = new Set(state.flags);
  effect.clearFlags.forEach((f) => flagSet.delete(f));
  effect.setFlags.forEach((f) => flagSet.add(f));

  // 局部变量：仅支线场景可写，且必须声明在当前所属支线
  let nextLocals: Record<string, number | boolean> | null = null;
  const frame = state.callStack.length > 0 ? state.callStack[state.callStack.length - 1] : null;
  if (effect.localOps.length > 0) {
    if (!sub || !frame || !ctx.localDefs) {
      throw new ChoiceApplicationError('主线场景的选择不能写支线局部变量');
    }
    nextLocals = { ...frame.locals };
    const intMerged = new Map<string, number>();
    for (const op of effect.localOps) {
      const def: LocalVarDef | undefined = sub.locals.find((v) => v.id === op.var);
      if (!def) {
        throw new ChoiceApplicationError(`效果引用了支线「${sub.name}」未声明的局部变量：${op.var}`);
      }
      if (def.type === 'bool') {
        if (typeof op.value !== 'boolean') {
          throw new ChoiceApplicationError(`布尔局部变量「${def.name}」只能置真/置假`);
        }
        nextLocals[op.var] = op.value;
      } else {
        if (typeof op.value !== 'number' || !integerDelta(op.value)) {
          throw new ChoiceApplicationError(`整数局部变量「${def.name}」的变化量必须是整数`);
        }
        intMerged.set(op.var, (intMerged.get(op.var) ?? 0) + op.value);
      }
    }
    for (const [varId, delta] of intMerged) {
      const def = sub.locals.find((v) => v.id === varId)!;
      const current = Number(nextLocals[varId] ?? 0);
      const next = current + delta;
      if (next < def.min || next > def.max) {
        throw new ChoiceApplicationError(
          `局部变量「${def.name}」将变为 ${next}，超出声明范围 [${def.min}, ${def.max}]`,
        );
      }
      nextLocals[varId] = next;
    }
  }

  return { nextInventory, nextFlags: [...flagSet].sort(), nextLocals };
}

/** 为一次调用建立栈帧：保存本次返回场景、调用选择与按声明初始化的局部变量 */
function buildFrame(state: StoryState, choice: Choice, sub: SubroutineDef) {
  const locals: Record<string, number | boolean> = {};
  for (const def of sub.locals) {
    locals[def.id] = structuredClone(def.initial);
  }
  return {
    subroutineId: sub.id,
    returnSceneId: state.sceneId,
    viaChoiceId: choice.id,
    locals,
  };
}

/**
 * 执行一次选择，严格按题目规定的顺序：
 * 1. 在旧状态上判断条件（不满足直接失败，状态不变）
 * 2. 调用选择先做深度界限判断（超限直接失败，绝不先应用任何效果）
 * 3. 同物品/同局部整数增减先合计，统一核对 [0,max] / [min,max]
 * 4. 同一标记同时置真与置假 → 拒绝
 * 5. 全部通过后才同时应用效果，并按 goto/call/return/finish 切换控制流
 */
export function applyChoice(
  project: StoryProject,
  state: StoryState,
  choiceId: string,
  ctx: ConditionContext = buildContext(project, state),
): ApplyResult {
  const scene = getScene(project, state.sceneId);
  if (!scene) {
    throw new ChoiceApplicationError(`当前场景不存在：${state.sceneId}`);
  }
  if (scene.ending) {
    throw new ChoiceApplicationError('结局场景不再提供可执行选择');
  }
  const choice = scene.choices.find((c) => c.id === choiceId);
  if (!choice) {
    throw new ChoiceApplicationError(`当前场景不存在该选项：${choiceId}`);
  }

  // 1. 条件按旧状态判断
  if (!isConditionMet(choice.condition, state, ctx)) {
    throw new ChoiceApplicationError('选项条件在当前状态下不成立');
  }

  // 2. 深度界限在任何效果之前判断：不会“先扣道具再报错”
  if (choice.kind === 'call') {
    const sub = getSubroutine(project, choice.target);
    if (!sub) {
      throw new ChoiceApplicationError(`调用目标支线不存在：${choice.target}`);
    }
    if (wouldExceedDepth(project, state)) {
      throw new ChoiceApplicationError(
        `调用将超过最大调用深度 ${project.maxCallDepth}（当前第 ${state.callStack.length} 层）`,
      );
    }
  }
  if (choice.kind === 'return' && state.callStack.length === 0) {
    throw new ChoiceApplicationError('返回栈为空：没有正在进行的支线调用，不能返回');
  }

  const sub = currentSubroutine(project, state);
  const { nextInventory, nextFlags, nextLocals } = validateAndComputeEffect(
    project,
    state,
    choice.effects,
    ctx,
    sub,
  );

  // 先算出全局效果；局部变量只在当前帧上改，随后按控制流处理栈
  let nextSceneId: string;
  let resolvedSceneId: string | undefined;
  const nextStack = structuredClone(state.callStack);

  if (nextLocals && nextStack.length > 0) {
    nextStack[nextStack.length - 1].locals = nextLocals;
  }

  switch (choice.kind) {
    case 'goto': {
      const target = getScene(project, choice.target);
      if (!target) throw new ChoiceApplicationError(`选项指向不存在的场景：${choice.target}`);
      nextSceneId = target.id;
      break;
    }
    case 'call': {
      const called = getSubroutine(project, choice.target)!;
      const entry = getScene(project, called.entrySceneId);
      if (!entry) {
        throw new ChoiceApplicationError(`支线「${called.name}」的入口场景不存在：${called.entrySceneId}`);
      }
      // 保存“本次返回场景 + 调用选择 + 本次局部变量”，进入支线入口
      nextStack.push(buildFrame(state, choice, called));
      nextSceneId = entry.id;
      resolvedSceneId = entry.id;
      break;
    }
    case 'return': {
      // 弹栈回到本次调用处：同一支线从不同入口进入，会回到各自的调用场景
      const frame = nextStack.pop()!;
      nextSceneId = frame.returnSceneId;
      resolvedSceneId = frame.returnSceneId;
      break;
    }
    case 'finish': {
      // 明确结束整篇：清空调用栈，落到指定结局；空返回栈绝不被当作自动通关
      const ending = getScene(project, choice.target);
      if (!ending) {
        throw new ChoiceApplicationError(`结束整篇指向不存在的结局场景：${choice.target}`);
      }
      if (!ending.ending) {
        throw new ChoiceApplicationError(`结束整篇必须指向结局场景：${choice.target}`);
      }
      nextStack.length = 0;
      nextSceneId = ending.id;
      resolvedSceneId = ending.id;
      break;
    }
  }

  const nextState: StoryState = {
    sceneId: nextSceneId,
    flags: nextFlags,
    inventory: nextInventory,
    callStack: nextStack,
  };

  const step: PlayStep = {
    sceneId: scene.id,
    choiceId: choice.id,
    choiceText: choice.text,
    conditionText: choice.condition ? conditionToText(choice.condition) : null,
    conditionPassed: true,
    effectTexts: effectToTexts(project, choice.effects, sub),
    nextSceneId: choice.kind === 'goto' ? choice.target : nextSceneId,
    kind: choice.kind,
    subroutineId: choice.kind === 'call' ? choice.target : sub?.id ?? null,
    resolvedSceneId,
  };

  return { state: nextState, step };
}

/** 状态的完整序列化键：场景、背包、标记相同但调用栈/局部变量/返回点不同绝不归并 */
export function stateKey(state: StoryState): string {
  const inv = Object.keys(state.inventory)
    .sort()
    .map((k) => `${k}=${state.inventory[k]}`)
    .join(',');
  const flags = [...state.flags].sort().join(',');
  const stack = state.callStack
    .map((f) => {
      const locals = Object.keys(f.locals)
        .sort()
        .map((k) => `${k}=${String(f.locals[k])}`)
        .join(',');
      return `${f.subroutineId}>${f.returnSceneId}@${f.viaChoiceId}[${locals}]`;
    })
    .join('|');
  return `${state.sceneId}|${flags}|${inv}|${stack}`;
}

export function cloneState(state: StoryState): StoryState {
  return {
    sceneId: state.sceneId,
    flags: [...state.flags],
    inventory: { ...state.inventory },
    callStack: structuredClone(state.callStack),
  };
}
