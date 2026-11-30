// 发布前静态校验：阻止悬空场景、未知引用、非法表达式与违反支线调用语义的结构。
// 未解决的 error 级问题会阻止发布；warning 只提示不拦截。

import { collectRefs } from './condition';
import { MIN_SUPPORTED_CALL_DEPTH } from './engine';
import { normalizeProject } from './subroutine';
import type {
  Choice,
  Condition,
  StoryProject,
  SubroutineDef,
  ValidationIssue,
} from './types';

function push(
  issues: ValidationIssue[],
  level: ValidationIssue['level'],
  code: string,
  message: string,
  sceneId?: string,
  choiceId?: string,
  subroutineId?: string,
): void {
  issues.push({ level, code, message, sceneId, choiceId, subroutineId });
}

function validateCondition(
  cond: Condition | null,
  knownItems: Set<string>,
  knownFlags: Set<string>,
  localVars: Set<string> | null,
  issues: ValidationIssue[],
  sceneId: string,
  choiceId: string,
): void {
  if (cond === null) return;
  switch (cond.kind) {
    case 'flag':
      if (!knownFlags.has(cond.flag)) {
        push(issues, 'error', 'UNKNOWN_FLAG', `条件引用了未声明的标记：${cond.flag}`, sceneId, choiceId);
      }
      return;
    case 'cmp': {
      if (!knownItems.has(cond.item)) {
        push(issues, 'error', 'UNKNOWN_ITEM', `条件引用了未声明的物品：${cond.item}`, sceneId, choiceId);
      }
      if (!Number.isInteger(cond.value)) {
        push(issues, 'error', 'BAD_EXPR', `数量比较的常量必须是整数：${cond.value}`, sceneId, choiceId);
      }
      return;
    }
    case 'local':
    case 'lcmp': {
      if (!localVars) {
        push(issues, 'error', 'LOCAL_ON_MAIN', `主线场景不能引用支线局部变量：${cond.var}`, sceneId, choiceId);
        return;
      }
      if (!localVars.has(cond.var)) {
        push(issues, 'error', 'UNKNOWN_LOCAL', `条件引用了本支线未声明的局部变量：${cond.var}`, sceneId, choiceId);
      }
      if (cond.kind === 'lcmp' && !Number.isInteger(cond.value)) {
        push(issues, 'error', 'BAD_EXPR', `局部整数比较的常量必须是整数：${cond.value}`, sceneId, choiceId);
      }
      return;
    }
    case 'and':
    case 'or':
      if (cond.children.length === 0) {
        push(issues, 'error', 'BAD_EXPR', `${cond.kind === 'and' ? '与' : '或'}条件不能为空`, sceneId, choiceId);
      }
      cond.children.forEach((c) =>
        validateCondition(c, knownItems, knownFlags, localVars, issues, sceneId, choiceId),
      );
      return;
    case 'not':
      validateCondition(cond.child, knownItems, knownFlags, localVars, issues, sceneId, choiceId);
      return;
  }
}

function validateLocalOps(
  choice: Choice,
  sub: SubroutineDef | null,
  issues: ValidationIssue[],
  sceneId: string,
): void {
  const ops = choice.effects.localOps ?? [];
  if (ops.length === 0) return;
  if (!sub) {
    push(issues, 'error', 'LOCAL_ON_MAIN', '主线场景的选择不能写支线局部变量', sceneId, choice.id);
    return;
  }
  const merged = new Map<string, number>();
  for (const op of ops) {
    const def = sub.locals.find((v) => v.id === op.var);
    if (!def) {
      push(issues, 'error', 'UNKNOWN_LOCAL', `效果引用了支线「${sub.name}」未声明的局部变量：${op.var}`, sceneId, choice.id, sub.id);
      continue;
    }
    if (def.type === 'bool') {
      if (typeof op.value !== 'boolean') {
        push(issues, 'error', 'BAD_LOCAL_OP', `布尔局部变量「${def.name}」只能置真/置假`, sceneId, choice.id, sub.id);
      }
    } else {
      if (typeof op.value !== 'number' || !Number.isInteger(op.value)) {
        push(issues, 'error', 'BAD_LOCAL_OP', `整数局部变量「${def.name}」的变化量必须是整数`, sceneId, choice.id, sub.id);
        continue;
      }
      merged.set(op.var, (merged.get(op.var) ?? 0) + op.value);
      if (Math.abs(op.value) > def.max - def.min) {
        push(
          issues,
          'error',
          'BAD_LOCAL_OP',
          `单次变化 ${op.value} 超过局部变量「${def.name}」可调范围宽度 ${def.max - def.min}，该选择永远无法执行`,
          sceneId,
          choice.id,
          sub.id,
        );
      }
    }
  }
  for (const [varId, delta] of merged) {
    const def = sub.locals.find((v) => v.id === varId)!;
    const base = Number(def.initial);
    if (base + delta < def.min || base + delta > def.max) {
      // 仅警告：运行时按当前值判断，未必真的越界
      push(
        issues,
        'warning',
        'LOCAL_RANGE',
        `局部变量「${def.name}」从初值 ${String(def.initial)} 净变化 ${delta} 会越过 [${def.min}, ${def.max}]，请确认实际路径`,
        sceneId,
        choice.id,
        sub.id,
      );
    }
  }
}

export function validateProject(project: StoryProject): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const scenes = project.scenes ?? [];
  const sceneIds = new Set(scenes.map((s) => s.id));
  const subs = project.subroutines ?? [];
  const subIds = new Set(subs.map((s) => s.id));
  const sceneById = new Map(scenes.map((s) => [s.id, s]));

  // 最大调用深度声明
  if (!Number.isInteger(project.maxCallDepth) || project.maxCallDepth < MIN_SUPPORTED_CALL_DEPTH) {
    push(
      issues,
      'error',
      'BAD_DEPTH',
      `最大调用深度必须是 ≥ ${MIN_SUPPORTED_CALL_DEPTH} 的整数（当前：${String(project.maxCallDepth)}）`,
    );
  }

  // 物品与标记声明
  const knownItems = new Set<string>();
  for (const item of project.items ?? []) {
    if (!item.id.trim()) push(issues, 'error', 'EMPTY_ID', '存在没有 id 的物品声明');
    if (knownItems.has(item.id)) push(issues, 'error', 'DUP_ID', `物品 id 重复：${item.id}`);
    knownItems.add(item.id);
    if (!Number.isInteger(item.max) || item.max <= 0) {
      push(issues, 'error', 'BAD_LIMIT', `物品「${item.name || item.id}」的上限必须是正整数（当前：${item.max}）`);
    }
    const init = project.initialInventory?.[item.id] ?? 0;
    if (!Number.isInteger(init) || init < 0 || init > item.max) {
      push(issues, 'error', 'BAD_INITIAL', `物品「${item.name || item.id}」初值 ${init} 超出 [0, ${item.max}]`);
    }
  }
  const knownFlags = new Set<string>();
  for (const flag of project.flags ?? []) {
    if (!flag.id.trim()) push(issues, 'error', 'EMPTY_ID', '存在没有 id 的标记声明');
    if (knownFlags.has(flag.id)) push(issues, 'error', 'DUP_ID', `标记 id 重复：${flag.id}`);
    knownFlags.add(flag.id);
  }
  for (const f of project.initialFlags ?? []) {
    if (!knownFlags.has(f)) push(issues, 'error', 'UNKNOWN_FLAG', `初态引用了未声明标记：${f}`);
  }

  // 支线定义与局部变量
  const subLocalVars = new Map<string, Set<string>>();
  for (const sub of subs) {
    if (!sub.id.trim()) push(issues, 'error', 'EMPTY_ID', '存在没有 id 的支线定义', undefined, undefined, sub.id);
    const localIds = new Set<string>();
    subLocalVars.set(sub.id, localIds);
    for (const v of sub.locals ?? []) {
      if (!v.id.trim()) push(issues, 'error', 'EMPTY_ID', `支线「${sub.name}」存在没有 id 的局部变量`, undefined, undefined, sub.id);
      if (localIds.has(v.id)) {
        push(issues, 'error', 'DUP_ID', `支线「${sub.name}」局部变量 id 重复：${v.id}`, undefined, undefined, sub.id);
      }
      localIds.add(v.id);
      if (v.type === 'int') {
        if (!Number.isInteger(v.min) || !Number.isInteger(v.max) || v.min > v.max) {
          push(issues, 'error', 'BAD_LOCAL_LIMIT', `局部整数「${v.name}」上下界非法：[${v.min}, ${v.max}]`, undefined, undefined, sub.id);
        }
        if (typeof v.initial !== 'number' || !Number.isInteger(v.initial) || v.initial < v.min || v.initial > v.max) {
          push(issues, 'error', 'BAD_LOCAL_INITIAL', `局部整数「${v.name}」初值 ${String(v.initial)} 超出 [${v.min}, ${v.max}]`, undefined, undefined, sub.id);
        }
      } else if (typeof v.initial !== 'boolean') {
        push(issues, 'error', 'BAD_LOCAL_INITIAL', `局部布尔「${v.name}」初值必须是布尔`, undefined, undefined, sub.id);
      }
    }
    if (!sceneIds.has(sub.entrySceneId)) {
      push(issues, 'error', 'BAD_ENTRY', `支线「${sub.name}」的入口场景不存在：${sub.entrySceneId}`, undefined, undefined, sub.id);
    } else if (sceneById.get(sub.entrySceneId)!.subroutineId !== sub.id) {
      push(issues, 'error', 'BAD_ENTRY', `支线「${sub.name}」的入口场景不属于本支线`, sub.entrySceneId, undefined, sub.id);
    }
    for (const exit of sub.exits ?? []) {
      if (exit.kind === 'finish') {
        const ending = exit.endingSceneId ? sceneById.get(exit.endingSceneId) : undefined;
        if (!ending) {
          push(issues, 'error', 'BAD_EXIT', `支线「${sub.name}」的结束出口「${exit.label}」缺少结局场景`, undefined, undefined, sub.id);
        } else if (!ending.ending) {
          push(issues, 'error', 'BAD_EXIT', `支线「${sub.name}」的结束出口指向的不是结局场景：${ending.title}`, ending.id, undefined, sub.id);
        } else if (ending.subroutineId !== null) {
          push(issues, 'error', 'BAD_EXIT', `结束整篇的结局场景必须在主线，不能位于支线内：${ending.title}`, ending.id, undefined, sub.id);
        }
      }
    }
  }
  const subIdList = subs.map((s) => s.id);
  if (new Set(subIdList).size !== subIdList.length) {
    push(issues, 'error', 'DUP_ID', '存在 id 重复的支线定义');
  }

  // 场景结构
  if (scenes.length === 0) {
    push(issues, 'error', 'NO_SCENE', '作品至少需要一个场景');
  }
  if (!project.startSceneId) {
    push(issues, 'error', 'NO_START', '尚未设置起点场景');
  } else if (!sceneIds.has(project.startSceneId)) {
    push(issues, 'error', 'BAD_START', `起点场景不存在：${project.startSceneId}`);
  } else if (sceneById.get(project.startSceneId)!.subroutineId !== null) {
    push(issues, 'error', 'BAD_START', '起点场景必须是主线场景，不能位于支线内', project.startSceneId);
  }

  const endings = scenes.filter((s) => s.ending);
  if (endings.length === 0) {
    push(issues, 'warning', 'NO_ENDING', '还没有任何结局场景，玩家无法走到正式结局');
  }

  for (const scene of scenes) {
    const sub = scene.subroutineId ? subs.find((x) => x.id === scene.subroutineId) ?? null : null;
    if (scene.subroutineId && !subIds.has(scene.subroutineId)) {
      push(issues, 'error', 'UNKNOWN_SUBROUTINE', `场景「${scene.title || scene.id}」归属的支线不存在：${scene.subroutineId}`, scene.id);
    }
    if (scene.ending && scene.subroutineId) {
      push(issues, 'error', 'ENDING_IN_SUB', `结局场景「${scene.title || scene.id}」不能位于支线内；支线请用“结束整篇”出口指向主线结局`, scene.id, undefined, scene.subroutineId);
    }
    if (!scene.title.trim() && !scene.text.trim()) {
      push(issues, 'warning', 'EMPTY_SCENE', `场景 ${scene.id} 没有标题与正文`, scene.id);
    }
    if (scene.ending && scene.choices.length > 0) {
      push(
        issues,
        'warning',
        'ENDING_CHOICES',
        `结局场景「${scene.title || scene.id}」上的选择永远不会对玩家显示`,
        scene.id,
      );
    }
    if (!scene.ending && scene.choices.length === 0) {
      push(issues, 'warning', 'DEAD_END', `非结局场景「${scene.title || scene.id}」没有任何选择，玩家会被困住`, scene.id);
    }

    const localVars = sub ? subLocalVars.get(sub.id)! : null;

    for (const choice of scene.choices) {
      // 控制流目标校验
      if (choice.kind === 'goto') {
        if (!sceneIds.has(choice.target)) {
          push(issues, 'error', 'DANGLING_LINK', `选择「${choice.text || choice.id}」指向不存在的场景：${choice.target}`, scene.id, choice.id);
        } else {
          const target = sceneById.get(choice.target)!;
          if (sub === null && target.subroutineId !== null) {
            push(issues, 'error', 'CROSS_DOMAIN', `主线场景不能直接跳进支线，请改用“调用支线”选择：${choice.text || choice.id}`, scene.id, choice.id);
          } else if (sub && target.subroutineId !== sub.id) {
            push(issues, 'error', 'CROSS_DOMAIN', `支线内只能走向本支线场景；返回请用“返回”，结束请用“结束整篇”：${choice.text || choice.id}`, scene.id, choice.id, sub.id);
          }
        }
      } else if (choice.kind === 'call') {
        if (!subIds.has(choice.target)) {
          push(issues, 'error', 'DANGLING_CALL', `选择「${choice.text || choice.id}」调用了不存在的支线：${choice.target}`, scene.id, choice.id, sub?.id);
        }
      } else if (choice.kind === 'return') {
        if (!sub) {
          push(issues, 'error', 'RETURN_ON_MAIN', '主线场景上不能放置“返回调用处”出口', scene.id, choice.id);
        }
      } else if (choice.kind === 'finish') {
        if (!sub) {
          push(issues, 'error', 'FINISH_ON_MAIN', '“结束整篇”是支线出口；主线请直接连线到结局场景', scene.id, choice.id);
        }
        if (!sceneIds.has(choice.target)) {
          push(issues, 'error', 'DANGLING_LINK', `结束出口指向不存在的场景：${choice.target}`, scene.id, choice.id, sub?.id);
        } else {
          const ending = sceneById.get(choice.target)!;
          if (!ending.ending) {
            push(issues, 'error', 'BAD_EXIT', `结束整篇必须指向结局场景：${choice.target}`, scene.id, choice.id, sub?.id);
          } else if (ending.subroutineId !== null) {
            push(issues, 'error', 'BAD_EXIT', `结束整篇的结局场景必须在主线：${choice.target}`, scene.id, choice.id, sub?.id);
          }
        }
      }

      validateCondition(
        choice.condition,
        knownItems,
        knownFlags,
        localVars,
        issues,
        scene.id,
        choice.id,
      );

      // 全局效果引用与冲突
      const effect = choice.effects;
      const set = new Set(effect.setFlags);
      for (const f of effect.setFlags) {
        if (!knownFlags.has(f)) {
          push(issues, 'error', 'UNKNOWN_FLAG', `效果引用了未声明标记：${f}`, scene.id, choice.id);
        }
      }
      for (const f of effect.clearFlags) {
        if (!knownFlags.has(f)) {
          push(issues, 'error', 'UNKNOWN_FLAG', `效果引用了未声明标记：${f}`, scene.id, choice.id);
        }
        if (set.has(f)) {
          push(
            issues,
            'error',
            'FLAG_CONFLICT',
            `标记「${f}」被同次选择同时置真与置假，必须二选一`,
            scene.id,
            choice.id,
          );
        }
      }

      const merged = new Map<string, number>();
      const hasGain = new Set<string>();
      const hasLoss = new Set<string>();
      for (const op of effect.itemOps) {
        if (!knownItems.has(op.item)) {
          push(issues, 'error', 'UNKNOWN_ITEM', `效果引用了未声明物品：${op.item}`, scene.id, choice.id);
          continue;
        }
        if (!Number.isInteger(op.delta)) {
          push(issues, 'error', 'BAD_DELTA', `物品「${op.item}」变化量必须是整数`, scene.id, choice.id);
        }
        if (op.delta > 0) hasGain.add(op.item);
        if (op.delta < 0) hasLoss.add(op.item);
        merged.set(op.item, (merged.get(op.item) ?? 0) + op.delta);
        const def = project.items.find((i) => i.id === op.item);
        if (def && Number.isInteger(op.delta) && Math.abs(op.delta) > def.max) {
          push(
            issues,
            'error',
            'BAD_DELTA',
            `单次变化 ${op.delta} 超过物品「${def.name}」上限 ${def.max}，该选择永远无法执行`,
            scene.id,
            choice.id,
          );
        }
      }
      for (const itemId of merged.keys()) {
        if (hasGain.has(itemId) && hasLoss.has(itemId)) {
          const def = project.items.find((i) => i.id === itemId);
          push(
            issues,
            'warning',
            'MIXED_ITEM_OPS',
            `选择「${choice.text || choice.id}」同时得失物品「${def?.name ?? itemId}」，运行时按净值 ${merged.get(itemId)} 合计`,
            scene.id,
            choice.id,
          );
        }
      }

      validateLocalOps(choice, sub, issues, scene.id);

      // 条件引用汇总（双重保险，结构错误也能拦）
      const refs = collectRefs(choice.condition);
      refs.items.forEach((id) => {
        if (!knownItems.has(id)) {
          push(issues, 'error', 'UNKNOWN_ITEM', `条件引用了未声明物品：${id}`, scene.id, choice.id);
        }
      });
      refs.flags.forEach((id) => {
        if (!knownFlags.has(id)) {
          push(issues, 'error', 'UNKNOWN_FLAG', `条件引用了未声明标记：${id}`, scene.id, choice.id);
        }
      });
      refs.locals.forEach((id) => {
        if (!localVars || !localVars.has(id)) {
          push(issues, 'error', 'UNKNOWN_LOCAL', `条件引用了本支线未声明的局部变量：${id}`, scene.id, choice.id, sub?.id);
        }
      });
    }
  }

  // 可达性（忽略条件的静态闭包）：goto/call/finish 都能抵达新场景，return 回到已可达的调用处
  const reachable = new Set<string>();
  if (project.startSceneId && sceneIds.has(project.startSceneId)) {
    const queue = [project.startSceneId];
    reachable.add(project.startSceneId);
    while (queue.length > 0) {
      const id = queue.shift()!;
      const sc = sceneById.get(id)!;
      for (const choice of sc.choices) {
        let nextId: string | null = null;
        if (choice.kind === 'goto' || choice.kind === 'finish') nextId = choice.target;
        if (choice.kind === 'call' && subIds.has(choice.target)) {
          const called = subs.find((x) => x.id === choice.target)!;
          nextId = called.entrySceneId;
        }
        if (nextId && sceneIds.has(nextId) && !reachable.has(nextId)) {
          reachable.add(nextId);
          queue.push(nextId);
        }
      }
    }
  }
  for (const scene of scenes) {
    if (!reachable.has(scene.id)) {
      push(
        issues,
        'error',
        'ORPHAN_SCENE',
        `悬空场景「${scene.title || scene.id}」：没有任何选择或支线调用能到达它`,
        scene.id,
        undefined,
        scene.subroutineId ?? undefined,
      );
    }
  }

  // 有调用选择但支线无人返回/结束的提示（警告，不拦截）
  for (const sub of subs) {
    const subScenes = scenes.filter((s) => s.subroutineId === sub.id);
    const hasExit = subScenes.some((s) => s.choices.some((c) => c.kind === 'return' || c.kind === 'finish'));
    const called = scenes.some((s) => s.choices.some((c) => c.kind === 'call' && c.target === sub.id));
    if (called && !hasExit) {
      push(
        issues,
        'warning',
        'NO_SUB_EXIT',
        `支线「${sub.name}」没有任何“返回/结束整篇”出口，进入后无法正常离开`,
        undefined,
        undefined,
        sub.id,
      );
    }
  }

  return issues;
}

export function hasBlockingErrors(issues: ValidationIssue[]): boolean {
  return issues.some((i) => i.level === 'error');
}

/** 导入时的结构体检：文件格式/字段缺失等（缺引用由 validateProject 继续细查） */
export function validateProjectShape(raw: unknown): string[] {
  const { errors } = normalizeProject(raw);
  if (errors.length > 0) return errors;
  const p = raw as Record<string, unknown>;
  const shapeErrors: string[] = [];
  const checkArray = (key: string): unknown[] => {
    if (!Array.isArray(p[key])) {
      shapeErrors.push(`字段 ${key} 缺失或不是数组`);
      return [];
    }
    return p[key] as unknown[];
  };
  checkArray('items');
  checkArray('flags');
  checkArray('subroutines');
  const scenes = checkArray('scenes');
  scenes.forEach((s, idx) => {
    const scene = s as Record<string, unknown> | null;
    if (!scene || typeof scene !== 'object' || typeof scene.id !== 'string') {
      shapeErrors.push(`第 ${idx + 1} 个场景结构非法（缺少 id）`);
      return;
    }
    if (!Array.isArray(scene.choices)) shapeErrors.push(`场景 ${scene.id} 缺少 choices 数组`);
  });
  if (p.initialInventory !== undefined && (typeof p.initialInventory !== 'object' || p.initialInventory === null)) {
    shapeErrors.push('initialInventory 必须是对象');
  }
  return shapeErrors;
}
