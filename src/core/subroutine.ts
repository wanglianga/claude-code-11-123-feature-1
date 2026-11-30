// 支线相关的工程归一化、发布展开分析与存档完整性校验。
// 两种发布形态都支持，这里用同一组数据把二者的代价算清楚：
//   - 按调用处展开：后继直读，但每个入口都要复制一份支线节点；
//   - 共享支线 + 返回栈：节点少，但存档/返回必须恢复精确上下文（返回场景 + 各帧局部变量）。

import type {
  Choice,
  Scene,
  StoryProject,
  StoryState,
  SubroutineDef,
  SubroutineId,
} from './types';

/** 把旧版本（无支线字段）工程就地补齐为当前结构；字段类型异常时返回错误说明 */
export function normalizeProject(raw: unknown): { project?: StoryProject; errors: string[] } {
  const errors: string[] = [];
  if (typeof raw !== 'object' || raw === null) {
    return { errors: ['文件内容不是 JSON 对象'] };
  }
  const p = raw as Record<string, unknown>;
  if (p.format !== 'branchwork-story/v1') {
    errors.push(`格式标识不符（期望 branchwork-story/v1，实际：${String(p.format)}）`);
  }
  if (!Array.isArray(p.subroutines)) p.subroutines = [];
  if (typeof p.maxCallDepth !== 'number' || !Number.isInteger(p.maxCallDepth)) {
    // 旧工程没有深度声明：给到题目要求的最低保证
    p.maxCallDepth = 8;
  }
  if (Array.isArray(p.scenes)) {
    for (const s of p.scenes as Array<Record<string, unknown>>) {
      if (s.subroutineId === undefined) s.subroutineId = null;
      if (Array.isArray(s.choices)) {
        for (const c of s.choices as Array<Record<string, unknown>>) {
          if (typeof c.kind !== 'string') c.kind = 'goto';
          const eff = c.effects as Record<string, unknown> | undefined;
          if (eff && !Array.isArray(eff.localOps)) eff.localOps = [];
        }
      }
    }
  }
  if (errors.length > 0) return { errors };
  return { project: raw as StoryProject, errors: [] };
}

export interface CallSiteInfo {
  sceneId: string;
  choiceId: string;
  subroutineId: SubroutineId;
}

export interface SubroutineExpansion {
  subroutineId: SubroutineId;
  name: string;
  /** 调用本支线的入口数 */
  entries: number;
  /** 本支线的共享场景节点数 */
  sceneCount: number;
  /** 若按调用处展开，需要复制出的节点实例数 = entries × sceneCount */
  expandedNodes: number;
}

export interface ExpansionStats {
  /** 调用选择（入口）总数 */
  entryCount: number;
  /** 共享支线定义数 */
  subroutineCount: number;
  /** 共享模式下的支线节点总数（不复制） */
  sharedSceneCount: number;
  /** 全部改走“按调用处展开”时的节点实例总数（每个入口复制整段支线） */
  expandedInstanceCount: number;
  /**
   * 共享模式必须记住的返回记录条数（静态调用点数）；
   * 运行时同一时刻并存的返回帧还受 maxCallDepth 约束。
   */
  returnRecordCount: number;
  /** 运行时单条调用链允许并存的最大返回帧数 */
  maxConcurrentFrames: number;
  callSites: CallSiteInfo[];
  perSubroutine: SubroutineExpansion[];
}

function collectCallSites(project: StoryProject): CallSiteInfo[] {
  const out: CallSiteInfo[] = [];
  for (const scene of project.scenes) {
    for (const choice of scene.choices) {
      if (choice.kind === 'call') {
        out.push({ sceneId: scene.id, choiceId: choice.id, subroutineId: choice.target });
      }
    }
  }
  return out;
}

/**
 * 计算两种发布形态的节点/返回记录代价。
 * 例：10 处入口复用一个 4 节点支线 → 共享节点 4、展开实例 40、返回记录 10。
 */
export function computeExpansionStats(project: StoryProject): ExpansionStats {
  const callSites = collectCallSites(project);
  const perSubroutine: SubroutineExpansion[] = project.subroutines.map((sub) => {
    const entries = callSites.filter((c) => c.subroutineId === sub.id).length;
    const sceneCount = project.scenes.filter((s) => s.subroutineId === sub.id).length;
    return {
      subroutineId: sub.id,
      name: sub.name,
      entries,
      sceneCount,
      expandedNodes: entries * sceneCount,
    };
  });
  const sharedSceneCount = project.scenes.filter((s) => s.subroutineId !== null).length;
  const expandedInstanceCount = perSubroutine.reduce((sum, x) => sum + x.expandedNodes, 0);
  return {
    entryCount: callSites.length,
    subroutineCount: project.subroutines.length,
    sharedSceneCount,
    expandedInstanceCount,
    returnRecordCount: callSites.length,
    maxConcurrentFrames: project.maxCallDepth,
    callSites,
    perSubroutine,
  };
}

export type SaveIntegrity = { ok: true } | { ok: false; reason: string };

/**
 * 读档完整性体检：在内容哈希已匹配的前提下，确认调用栈每一帧都能在“本快照”里精确恢复。
 * 任何一帧缺失、支线/返回场景被删、局部变量缺帧或越界，都只报“不可恢复”，
 * 绝不拿另一版本的支线定义自行拼接。
 */
export function checkSaveIntegrity(project: StoryProject, state: StoryState): SaveIntegrity {
  const fail = (reason: string): SaveIntegrity => ({ ok: false, reason: `存档不可恢复：${reason}` });

  if (!state || typeof state !== 'object') return fail('玩家状态结构非法');
  if (!Array.isArray(state.callStack)) return fail('缺少调用栈数据');
  if (!project.scenes.some((s) => s.id === state.sceneId)) {
    return fail(`当前场景在本快照中不存在：${state.sceneId}`);
  }
  if (state.callStack.length > project.maxCallDepth) {
    return fail(`调用栈层数 ${state.callStack.length} 超过声明的最大深度 ${project.maxCallDepth}`);
  }

  const sceneById = new Map(project.scenes.map((s) => [s.id, s]));
  const subById = new Map(project.subroutines.map((s) => [s.id, s]));

  // 栈顶支线必须与当前场景归属一致；栈空时当前场景必须是主线场景
  const currentScene = sceneById.get(state.sceneId)!;
  const topSub = state.callStack.length > 0 ? state.callStack[state.callStack.length - 1] : null;
  if (topSub) {
    if (currentScene.subroutineId !== topSub.subroutineId) {
      return fail('当前场景所属支线与调用栈栈顶不一致（缺失调用帧）');
    }
  } else if (currentScene.subroutineId !== null) {
    return fail('当前处于支线场景但调用栈为空（缺失调用帧）');
  }

  for (let depth = 0; depth < state.callStack.length; depth += 1) {
    const frame = state.callStack[depth];
    const sub: SubroutineDef | undefined = subById.get(frame.subroutineId);
    if (!sub) return fail(`第 ${depth + 1} 层调用的支线已不存在：${frame.subroutineId}`);

    const returnScene: Scene | undefined = sceneById.get(frame.returnSceneId);
    if (!returnScene) return fail(`第 ${depth + 1} 层记录的返回场景已不存在：${frame.returnSceneId}`);

    // 调用点选择必须仍在返回场景上，且仍指向同一支线（调用目标被删/改会在此暴露）
    const via: Choice | undefined = returnScene.choices.find((c) => c.id === frame.viaChoiceId);
    if (!via) {
      return fail(`第 ${depth + 1} 层的调用选择「${frame.viaChoiceId}」已被删除`);
    }
    if (via.kind !== 'call' || via.target !== frame.subroutineId) {
      return fail(`第 ${depth + 1} 层的调用选择已改作他用，无法还原本次调用`);
    }

    if (!frame.locals || typeof frame.locals !== 'object') {
      return fail(`第 ${depth + 1} 层缺少局部变量快照`);
    }
    const localKeys = Object.keys(frame.locals).sort();
    const defKeys = sub.locals.map((v) => v.id).sort();
    if (localKeys.length !== defKeys.length || localKeys.some((k, i) => k !== defKeys[i])) {
      return fail(`第 ${depth + 1} 层局部变量集合与支线「${sub.name}」声明不一致（缺帧或版本不符）`);
    }
    for (const def of sub.locals) {
      const value = frame.locals[def.id];
      if (def.type === 'bool') {
        if (typeof value !== 'boolean') return fail(`局部变量「${def.name}」的值不是布尔`);
      } else if (typeof value !== 'number' || !Number.isInteger(value) || value < def.min || value > def.max) {
        return fail(`局部变量「${def.name}」的值 ${String(value)} 超出 [${def.min}, ${def.max}]`);
      }
    }
  }

  // 全局背包/标记也必须落在本快照声明内
  for (const item of project.items) {
    const n = state.inventory?.[item.id];
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > item.max) {
      return fail(`物品「${item.name}」的存档值 ${String(n)} 超出 [0, ${item.max}]`);
    }
  }
  for (const f of state.flags ?? []) {
    if (!project.flags.some((d) => d.id === f)) return fail(`存档标记在本快照中未声明：${f}`);
  }
  return { ok: true };
}
