import { describe, expect, it } from 'vitest';
import {
  applyChoice,
  availableChoices,
  buildContext,
  callDepth,
  describeChoices,
  initialState,
  ChoiceApplicationError,
  stateKey,
} from './engine';
import { validateProject, hasBlockingErrors } from './validation';
import {
  computeExpansionStats,
  checkSaveIntegrity,
} from './subroutine';
import { publishProject } from './publish';
import { createSave, verifySaveLoadable, verifySaveBinding } from './transfer';
import { searchRoute } from './search';
import { createSampleStory } from './sampleStory';
import type { Choice, Scene, StoryProject, StoryState, SubroutineDef } from './types';

const EMPTY = { itemOps: [], setFlags: [], clearFlags: [], localOps: [] };

function choiceByKind(scene: Scene, kind: Choice['kind']): Choice {
  const found = scene.choices.find((c) => c.kind === kind);
  if (!found) throw new Error(`场景 ${scene.id} 没有 ${kind} 选择`);
  return found;
}

function findScene(p: StoryProject, id: string): Scene {
  const s = p.scenes.find((x) => x.id === id);
  if (!s) throw new Error(`缺少场景 ${id}`);
  return s;
}

/**
 * 构造“10 处入口复用 4 节点支线”的工程：
 * 主线 m0..m9 链式相连且每个都能调用同一支线 sub_q；支线 4 个节点，含布尔与整数局部变量、
 * 返回出口与结束整篇出口；另有全局物品 coin 用于验证支线内的全局修改会被保留。
 */
function buildTenEntryProject(maxCallDepth = 8): StoryProject {
  const now = new Date('2026-11-30T08:00:00.000Z').toISOString();
  const scenes: Scene[] = [];
  for (let i = 0; i < 10; i += 1) {
    const choices: Choice[] = [];
    if (i < 9) {
      choices.push({ id: `g_m${i}`, text: `去 m${i + 1}`, condition: null, effects: EMPTY, kind: 'goto', target: `m${i + 1}` });
    } else {
      choices.push({ id: 'g_main_end', text: '主线结局', condition: null, effects: EMPTY, kind: 'goto', target: 'main_end' });
    }
    choices.push({ id: `call_m${i}`, text: `在 m${i} 问路`, condition: null, effects: EMPTY, kind: 'call', target: 'sub_q' });
    scenes.push({
      id: `m${i}`, title: `主线 ${i}`, text: '', x: i * 40, y: 0, ending: false, subroutineId: null, choices,
    });
  }
  scenes.push({ id: 'main_end', title: '主线结局', text: '', x: 420, y: 0, ending: true, subroutineId: null, choices: [] });
  scenes.push({ id: 'end_scene', title: '问路指引结局', text: '', x: 420, y: 200, ending: true, subroutineId: null, choices: [] });

  const subScenes: Scene[] = [
    {
      id: 'q0', title: '问路·搭话', text: '', x: 0, y: 300, ending: false, subroutineId: 'sub_q',
      choices: [
        { id: 'q0_q1', text: '追问', condition: null, effects: EMPTY, kind: 'goto', target: 'q1' },
        { id: 'q0_q3', text: '直接道别', condition: null, effects: EMPTY, kind: 'goto', target: 'q3' },
      ],
    },
    {
      id: 'q1', title: '问路·细节', text: '', x: 160, y: 300, ending: false, subroutineId: 'sub_q',
      choices: [
        {
          id: 'q1_set', text: '记住路线并拾起一枚铜板', condition: null,
          effects: {
            itemOps: [{ item: 'coin', delta: 1 }], setFlags: [], clearFlags: [],
            localOps: [{ var: 'b', value: true }, { var: 'n', value: 1 }],
          },
          kind: 'goto', target: 'q2',
        },
      ],
    },
    {
      id: 'q2', title: '问路·确认', text: '', x: 320, y: 300, ending: false, subroutineId: 'sub_q',
      choices: [{ id: 'q2_q3', text: '去道别', condition: null, effects: EMPTY, kind: 'goto', target: 'q3' }],
    },
    {
      id: 'q3', title: '问路·道别', text: '', x: 480, y: 300, ending: false, subroutineId: 'sub_q',
      choices: [
        { id: 'q3_ret', text: '返回本次来处', condition: null, effects: EMPTY, kind: 'return', target: '' },
        { id: 'q3_fin', text: '凭路线结束整篇', condition: null, effects: EMPTY, kind: 'finish', target: 'end_scene' },
      ],
    },
  ];

  const sub: SubroutineDef = {
    id: 'sub_q',
    name: '问路',
    entrySceneId: 'q0',
    locals: [
      { id: 'b', name: '记住路线', type: 'bool', min: 0, max: 0, initial: false },
      { id: 'n', name: '追问次数', type: 'int', min: 0, max: 3, initial: 0 },
    ],
    exits: [
      { id: 'e1', label: '返回', kind: 'return', endingSceneId: null },
      { id: 'e2', label: '结束', kind: 'finish', endingSceneId: 'end_scene' },
    ],
  };

  return {
    format: 'branchwork-story/v1',
    id: 'ten-entry',
    title: '十入口问路',
    author: '',
    createdAt: now,
    updatedAt: now,
    startSceneId: 'm0',
    maxCallDepth,
    items: [{ id: 'coin', name: '铜板', max: 5 }],
    flags: [],
    initialInventory: { coin: 0 },
    initialFlags: [],
    subroutines: [sub],
    scenes: [...scenes, ...subScenes],
  };
}

function published(p: StoryProject) {
  const out = publishProject(p, [], new Date('2026-11-30T09:00:00.000Z').toISOString());
  if (!out.ok || !out.snapshot) throw new Error(`发布失败：${out.errors.join('；')}`);
  return out.snapshot;
}

function published2(p: StoryProject) {
  const out = publishProject(p, [1], new Date('2026-11-30T10:00:00.000Z').toISOString());
  if (!out.ok || !out.snapshot) throw new Error(`发布失败：${out.errors.join('；')}`);
  return out.snapshot;
}

describe('支线展开统计（10 入口 × 4 节点）', () => {
  it('共享节点 4、展开实例 40、返回记录 10，样例工程为 2 入口 4 节点', () => {
    const p = buildTenEntryProject();
    expect(validateProject(p).filter((i) => i.level === 'error')).toEqual([]);
    const stats = computeExpansionStats(p);
    expect(stats.entryCount).toBe(10);
    expect(stats.sharedSceneCount).toBe(4);
    expect(stats.expandedInstanceCount).toBe(40);
    expect(stats.returnRecordCount).toBe(10);
    expect(stats.maxConcurrentFrames).toBe(8);
    expect(stats.perSubroutine[0]).toMatchObject({ entries: 10, sceneCount: 4, expandedNodes: 40 });

    const sample = createSampleStory();
    const sStats = computeExpansionStats(sample);
    expect(sStats.entryCount).toBe(2);
    expect(sStats.sharedSceneCount).toBe(4);
    expect(sStats.expandedInstanceCount).toBe(8);
  });
});

describe('调用保存返回场景：不同入口进入，存档读档后各自回到本次调用处', () => {
  it('从 m0 进入：存档→读档→返回，回到 m0', () => {
    const p = buildTenEntryProject();
    const snapshot = published(p);
    let s = initialState(p);
    s = applyChoice(p, s, choiceByKind(findScene(p, 'm0'), 'call').id).state;
    expect(s.sceneId).toBe('q0');
    expect(callDepth(s)).toBe(1);
    expect(s.callStack[0].returnSceneId).toBe('m0');
    // 走到 q1 改局部与全局，再存档
    s = applyChoice(p, s, 'q0_q1').state;
    s = applyChoice(p, s, 'q1_set').state;
    const save = createSave(snapshot, s, [], 'm0 中途', new Date().toISOString());
    const check = verifySaveLoadable(save, snapshot);
    expect(check.ok).toBe(true);
    // 读档（精确恢复调用栈与局部变量）
    let loaded = structuredClone(save.state);
    expect(checkSaveIntegrity(p, loaded).ok).toBe(true);
    loaded = applyChoice(p, loaded, 'q2_q3').state;
    loaded = applyChoice(p, loaded, 'q3_ret').state;
    expect(loaded.sceneId).toBe('m0');
    expect(loaded.callStack).toHaveLength(0);
  });

  it('从 m3 进入：存档→读档→返回，回到 m3（与 m0 入口互不串台）', () => {
    const p = buildTenEntryProject();
    const snapshot = published(p);
    let s = initialState(p);
    for (let i = 0; i < 3; i += 1) s = applyChoice(p, s, `g_m${i}`).state;
    expect(s.sceneId).toBe('m3');
    s = applyChoice(p, s, 'call_m3').state;
    expect(s.callStack[0].returnSceneId).toBe('m3');
    const save = createSave(snapshot, s, [], 'm3 入口', new Date().toISOString());
    expect(verifySaveLoadable(save, snapshot).ok).toBe(true);
    let loaded = structuredClone(save.state);
    loaded = applyChoice(p, loaded, 'q0_q3').state;
    loaded = applyChoice(p, loaded, 'q3_ret').state;
    expect(loaded.sceneId).toBe('m3');
    expect(loaded.callStack).toHaveLength(0);
  });

  it('返回不抹掉合法全局效果，但丢弃本次局部变量', () => {
    const p = buildTenEntryProject();
    let s = initialState(p);
    s = applyChoice(p, s, 'call_m0').state;
    s = applyChoice(p, s, 'q0_q1').state;
    s = applyChoice(p, s, 'q1_set').state; // coin+1，b=true，n=1
    expect(s.inventory.coin).toBe(1);
    expect(s.callStack[0].locals.n).toBe(1);
    s = applyChoice(p, s, 'q2_q3').state;
    s = applyChoice(p, s, 'q3_ret').state;
    expect(s.sceneId).toBe('m0');
    expect(s.inventory.coin).toBe(1); // 全局效果保留
    expect(s.callStack).toHaveLength(0); // 局部变量随帧销毁
  });
});

describe('局部变量遮蔽与边界', () => {
  it('嵌套调用中同名局部变量相互遮蔽，返回后外层值不变', () => {
    const p = buildTenEntryProject();
    // 再加一个支线 sub_b，同样声明局部 n，由 sub_q 的 q2 调用
    p.subroutines.push({
      id: 'sub_b', name: '内层问路', entrySceneId: 'b0',
      locals: [{ id: 'n', name: '追问次数', type: 'int', min: 0, max: 9, initial: 0 }],
      exits: [{ id: 'be', label: '返回', kind: 'return', endingSceneId: null }],
    });
    p.scenes.push({
      id: 'b0', title: '内层·搭话', text: '', x: 320, y: 460, ending: false, subroutineId: 'sub_b',
      choices: [
        { id: 'b_add', text: '内层 n+5', condition: null, effects: { ...EMPTY, localOps: [{ var: 'n', value: 5 }] }, kind: 'goto', target: 'b1' },
      ],
    });
    p.scenes.push({
      id: 'b1', title: '内层·道别', text: '', x: 480, y: 460, ending: false, subroutineId: 'sub_b',
      choices: [{ id: 'b_ret', text: '返回外层', condition: null, effects: EMPTY, kind: 'return', target: '' }],
    });
    findScene(p, 'q2').choices.push({ id: 'q2_call_b', text: '再问一个人', condition: null, effects: EMPTY, kind: 'call', target: 'sub_b' });
    expect(hasBlockingErrors(validateProject(p))).toBe(false);

    let s = initialState(p);
    s = applyChoice(p, s, 'call_m0').state; // 外层 n=0
    s = applyChoice(p, s, 'q0_q1').state;
    s = applyChoice(p, s, 'q1_set').state; // 外层 n=1，当前在 q2
    s = applyChoice(p, s, 'q2_call_b').state; // 进入内层，内层 n=0（遮蔽外层 n=1）
    expect(callDepth(s)).toBe(2);
    expect(s.callStack[0].locals.n).toBe(1);
    expect(s.callStack[1].locals.n).toBe(0);
    s = applyChoice(p, s, 'b_add').state; // 内层 n=5
    expect(s.callStack[1].locals.n).toBe(5);
    expect(s.callStack[0].locals.n).toBe(1); // 外层不受影响
    s = applyChoice(p, s, 'b_ret').state; // 内层返回，帧销毁
    expect(callDepth(s)).toBe(1);
    expect(s.sceneId).toBe('q2');
    expect(s.callStack[0].locals.n).toBe(1); // 外层同名局部仍是 1
  });

  it('整数局部变量越过声明上下界时整体失败，原值不变', () => {
    const p = buildTenEntryProject();
    let s = initialState(p);
    s = applyChoice(p, s, 'call_m0').state;
    s = applyChoice(p, s, 'q0_q1').state;
    s = applyChoice(p, s, 'q1_set').state; // n=1
    // 直接把 q1 的净增量改成 +5，超过上界 3：再次执行应失败
    findScene(p, 'q1').choices[0].effects.localOps = [
      { var: 'b', value: true },
      { var: 'n', value: 5 },
    ];
    const before = stateKey(s);
    expect(() => applyChoice(p, s, 'q1_set')).toThrow(ChoiceApplicationError);
    expect(stateKey(s)).toBe(before);
    expect(s.callStack[0].locals.n).toBe(1);
  });
});

describe('最大调用深度与递归触顶', () => {
  function recursionProject(depth: number): StoryProject {
    const p = buildTenEntryProject(depth);
    // 给足铜板与上限，确保递归触顶时是“深度错误”先于“道具越界”被拦截，从而验证不会先扣道具
    p.items[0].max = 10;
    p.initialInventory.coin = 10;
    // q0 增加一个自调用（直接递归），并附带 coin-1 效果，用来验证超限时不先扣道具
    findScene(p, 'q0').choices.push({
      id: 'q0_self', text: '再叫一个人问（递归）', condition: null,
      effects: { ...EMPTY, itemOps: [{ item: 'coin', delta: -1 }] },
      kind: 'call', target: 'sub_q',
    });
    return p;
  }

  it('允许递归到声明深度，触顶后禁用调用并解释，且不先扣道具', () => {
    const p = recursionProject(8);
    let s = initialState(p);
    s = applyChoice(p, s, 'call_m0').state; // 深度 1
    for (let d = 2; d <= 8; d += 1) {
      s = applyChoice(p, s, 'q0_self').state;
      expect(callDepth(s)).toBe(d);
    }
    expect(callDepth(s)).toBe(8);
    const ctx = buildContext(p, s);
    const self = describeChoices(p, s, ctx).find((a) => a.choice.id === 'q0_self')!;
    expect(self.available).toBe(false);
    expect(self.reason).toContain('最大调用深度 8');
    expect(availableChoices(p, s, ctx).some((c) => c.id === 'q0_self')).toBe(false);
    // 触顶不等于通关：当前并非结局场景，普通选择仍可走（可经 q3 的返回出口逐层返回）
    expect(findScene(p, s.sceneId).ending).toBe(false);
    expect(availableChoices(p, s, ctx).some((c) => c.id === 'q0_q3')).toBe(true);
    const coinBefore = s.inventory.coin;
    expect(() => applyChoice(p, s, 'q0_self')).toThrow(ChoiceApplicationError);
    expect(s.inventory.coin).toBe(coinBefore); // 没有先扣道具
  });

  it('验证器按相同深度语义检查结局：需要 9 层嵌套的结局在深度 8 下不可达，放宽到 9 则可达', () => {
    // 构造 s1..s9 链式调用，s9 结束整篇到 deep_end
    const now = new Date('2026-11-30T08:00:00.000Z').toISOString();
    const scenes: Scene[] = [
      { id: 'main', title: '主线', text: '', x: 0, y: 0, ending: false, subroutineId: null,
        choices: [{ id: 'm_call', text: '调用 s1', condition: null, effects: EMPTY, kind: 'call', target: 's1' }] },
      { id: 'deep_end', title: '深层结局', text: '', x: 400, y: 0, ending: true, subroutineId: null, choices: [] },
    ];
    const subs: SubroutineDef[] = [];
    for (let i = 1; i <= 9; i += 1) {
      const isLast = i === 9;
      scenes.push({
        id: `sc${i}`, title: `层 ${i}`, text: '', x: i * 120, y: 200, ending: false, subroutineId: `s${i}`,
        choices: isLast
          ? [{ id: `sc${i}_fin`, text: '结束整篇', condition: null, effects: EMPTY, kind: 'finish', target: 'deep_end' }]
          : [{ id: `sc${i}_call`, text: `调用 s${i + 1}`, condition: null, effects: EMPTY, kind: 'call', target: `s${i + 1}` },
             { id: `sc${i}_ret`, text: '返回', condition: null, effects: EMPTY, kind: 'return', target: '' }],
      });
      subs.push({
        id: `s${i}`, name: `支线${i}`, entrySceneId: `sc${i}`, locals: [],
        exits: isLast
          ? [{ id: `ex${i}`, label: '结束', kind: 'finish', endingSceneId: 'deep_end' }]
          : [{ id: `ex${i}`, label: '返回', kind: 'return', endingSceneId: null }],
      });
    }
    const base = {
      format: 'branchwork-story/v1' as const, id: 'deep', title: '深层', author: '', createdAt: now, updatedAt: now,
      startSceneId: 'main', items: [], flags: [], initialInventory: {}, initialFlags: [], scenes, subroutines: subs,
    };
    const p8: StoryProject = { ...base, maxCallDepth: 8 };
    const p9: StoryProject = { ...base, maxCallDepth: 9 };
    expect(hasBlockingErrors(validateProject(p8))).toBe(false);
    const r8 = searchRoute(p8, initialState(p8), 'deep_end', 'BFS', 20000);
    expect(r8.reachable).toBe(false);
    expect(r8.truncated).toBe(false);
    const r9 = searchRoute(p9, initialState(p9), 'deep_end', 'BFS', 20000);
    expect(r9.reachable).toBe(true);
    // 主线调用 s1（1）+ 支线间 8 次调用（s1→…→s9）+ s9 结束整篇（1）= 10 个选择步，
    // 其中并存的最大调用深度恰为 9
    expect(r9.depth).toBe(10);
    expect(r9.route!.filter((step) => step.kind === 'call')).toHaveLength(9);
    expect(r9.route!.filter((step) => step.kind === 'finish')).toHaveLength(1);
  });
});

describe('结束整篇与空返回栈', () => {
  it('finish 清空调用栈并落到主线结局；不会把空返回栈当自动通关', () => {
    const p = buildTenEntryProject();
    let s = initialState(p);
    s = applyChoice(p, s, 'call_m0').state;
    s = applyChoice(p, s, 'q0_q3').state;
    s = applyChoice(p, s, 'q3_fin').state;
    expect(s.sceneId).toBe('end_scene');
    expect(s.callStack).toHaveLength(0);
    expect(findScene(p, 'end_scene').ending).toBe(true);

    // 主线状态下若硬给一个 return 选择：禁用并报错，而不是通关
    const mainState: StoryState = { ...initialState(p), callStack: [] };
    const guard = describeChoices(p, mainState).filter((a) => a.choice.kind === 'return');
    expect(guard.every((a) => !a.available)).toBe(true);
  });
});

describe('调用目标删除与损坏存档', () => {
  it('调用目标支线被删：校验报错、选择禁用、执行抛错', () => {
    const p = buildTenEntryProject();
    p.subroutines = []; // 删掉支线定义，调用选择悬空
    const issues = validateProject(p);
    expect(issues.some((i) => i.code === 'DANGLING_CALL')).toBe(true);
    const s = initialState(p);
    const a = describeChoices(p, s).find((x) => x.choice.id === 'call_m0')!;
    expect(a.available).toBe(false);
    expect(a.reason).toContain('调用目标支线不存在');
    expect(() => applyChoice(p, s, 'call_m0')).toThrow(ChoiceApplicationError);
  });

  it('读档缺帧/帧引用被删/局部缺帧：只报不可恢复，不拼接另一版本', () => {
    const p = buildTenEntryProject();
    const snapshot = published(p);
    let s = initialState(p);
    s = applyChoice(p, s, 'call_m0').state;
    s = applyChoice(p, s, 'q0_q1').state;
    const goodSave = createSave(snapshot, s, [], '好档', new Date().toISOString());
    expect(verifySaveLoadable(goodSave, snapshot).ok).toBe(true);

    // 1) 缺失调用帧：人在支线场景却把栈清空
    const missingFrame = structuredClone(goodSave);
    missingFrame.state.callStack = [];
    const c1 = checkSaveIntegrity(p, missingFrame.state);
    expect(c1.ok).toBe(false);
    if (!c1.ok) expect(c1.reason).toContain('不可恢复');

    // 2) 调用选择被删除
    const p2 = structuredClone(p);
    findScene(p2, 'm0').choices = findScene(p2, 'm0').choices.filter((c) => c.id !== 'call_m0');
    const c2 = checkSaveIntegrity(p2, structuredClone(goodSave.state));
    expect(c2.ok).toBe(false);

    // 3) 局部变量集合与声明不符（缺帧）
    const p3 = structuredClone(p);
    p3.subroutines[0].locals = p3.subroutines[0].locals.filter((v) => v.id !== 'n');
    const c3 = checkSaveIntegrity(p3, structuredClone(goodSave.state));
    expect(c3.ok).toBe(false);

    // 4) 绑定到别的快照直接拒绝
    const other = published({ ...p, title: '改名后的另一版' });
    expect(verifySaveBinding(goodSave, other)).toBe(false);
    expect(verifySaveLoadable(goodSave, other).ok).toBe(false);
  });
});

describe('快照隔离：改支线后旧快照保留旧定义', () => {
  it('新发布影响所有调用处，但正在玩的旧快照与旧存档不变', () => {
    const p = buildTenEntryProject();
    const v1 = published(p);
    const oldState = initialState(v1.project);
    const oldSave = createSave(v1, oldState, [], '旧档', new Date().toISOString());

    const edited = structuredClone(p);
    edited.subroutines[0].name = '问路（改写版）';
    edited.subroutines[0].locals.push({ id: 'z', name: '新增局部', type: 'bool', min: 0, max: 0, initial: false });
    const v2 = published2(edited);
    expect(v2.version).toBe(2);
    // 旧快照保留旧定义
    expect(v1.project.subroutines[0].name).toBe('问路');
    expect(v1.project.subroutines[0].locals.some((x) => x.id === 'z')).toBe(false);
    // 旧档仍绑定旧快照可读；对新快照则绑定不符
    expect(verifySaveLoadable(oldSave, v1).ok).toBe(true);
    expect(verifySaveLoadable(oldSave, v2).ok).toBe(false);
  });
});

describe('样例工程整体校验与可达性', () => {
  it('示例零 error，问路支线可返回村口/河岸，也可结束整篇', () => {
    const p = createSampleStory();
    expect(validateProject(p).filter((i) => i.level === 'error')).toEqual([]);
    // 村口调用 → 返回村口
    let s = initialState(p);
    s = applyChoice(p, s, 'c_ask_village').state;
    expect(s.sceneId).toBe('sub_ask');
    s = applyChoice(p, s, 'c_sub_to_bye').state;
    s = applyChoice(p, s, 'c_sub_return').state;
    expect(s.sceneId).toBe('village');
    expect(s.callStack).toHaveLength(0);

    // 河岸调用，先问到路线（置局部 know_way），再结束整篇
    s = initialState(p);
    s = applyChoice(p, s, 'c_enter_forest').state;
    s = applyChoice(p, s, 'c_to_river').state;
    s = applyChoice(p, s, 'c_ask_fisher').state;
    expect(s.callStack[0].returnSceneId).toBe('riverbank');
    s = applyChoice(p, s, 'c_sub_to_hint').state; // know_way=true 且全局 got_directions
    expect(s.flags).toContain('got_directions');
    s = applyChoice(p, s, 'c_sub_hint_back').state;
    s = applyChoice(p, s, 'c_sub_to_bye').state;
    // 未满足 know_way 之外的结束条件此处已满足，结束出口可见
    const ctx = buildContext(p, s);
    expect(availableChoices(p, s, ctx).some((c) => c.id === 'c_sub_finish')).toBe(true);
    s = applyChoice(p, s, 'c_sub_finish').state;
    expect(s.sceneId).toBe('ending_guided');
    expect(s.callStack).toHaveLength(0);

    // 验证器能用相同调用语义找到该结局
    const r = searchRoute(p, initialState(p), 'ending_guided', 'BFS', 20000);
    expect(r.reachable).toBe(true);
    expect(r.route!.some((step) => step.kind === 'call')).toBe(true);
    expect(r.route!.some((step) => step.kind === 'finish')).toBe(true);
  });
});
