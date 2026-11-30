// 工程工厂与编辑期的不可变更新辅助。

import { uid } from '../core/hash';
import type {
  Choice,
  Condition,
  Effect,
  LocalVarDef,
  Scene,
  StoryProject,
  SubroutineDef,
} from '../core/types';
import { MIN_SUPPORTED_CALL_DEPTH } from '../core/engine';

export function emptyEffect(): Effect {
  return { itemOps: [], setFlags: [], clearFlags: [], localOps: [] };
}

export function emptyChoice(target = ''): Choice {
  return {
    id: uid('ch'),
    text: '新的选择',
    condition: null,
    effects: emptyEffect(),
    kind: 'goto',
    target,
  };
}

/** 调用支线的选择：target 为支线 id */
export function callChoice(subroutineId: string, text?: string): Choice {
  return {
    id: uid('ch'),
    text: text ?? '调用支线',
    condition: null,
    effects: emptyEffect(),
    kind: 'call',
    target: subroutineId,
  };
}

/** 支线出口：返回本次调用处 */
export function returnChoice(text = '返回调用处'): Choice {
  return {
    id: uid('ch'),
    text,
    condition: null,
    effects: emptyEffect(),
    kind: 'return',
    target: '',
  };
}

/** 支线出口：明确结束整篇，落到主线结局 */
export function finishChoice(endingSceneId: string, text = '结束整篇'): Choice {
  return {
    id: uid('ch'),
    text,
    condition: null,
    effects: emptyEffect(),
    kind: 'finish',
    target: endingSceneId,
  };
}

export function emptyLocalVar(type: LocalVarDef['type'] = 'int'): LocalVarDef {
  return {
    id: uid('loc'),
    name: type === 'bool' ? '新布尔局部' : '新整数局部',
    type,
    min: type === 'int' ? 0 : 0,
    max: type === 'int' ? 3 : 0,
    initial: type === 'int' ? 0 : false,
  };
}

export function emptySubroutine(entryScene: Scene): SubroutineDef {
  return {
    id: uid('sub'),
    name: '新支线',
    entrySceneId: entryScene.id,
    locals: [],
    exits: [{ id: uid('exit'), label: '返回调用处', kind: 'return', endingSceneId: null }],
  };
}

export function emptyScene(x: number, y: number, subroutineId: string | null = null): Scene {
  return {
    id: uid('sc'),
    title: '新场景',
    text: '',
    x,
    y,
    ending: false,
    subroutineId,
    choices: [],
  };
}

export function createEmptyStory(): StoryProject {
  const now = new Date().toISOString();
  const first = emptyScene(80, 200);
  first.title = '起点';
  return {
    format: 'branchwork-story/v1',
    id: uid('proj'),
    title: '未命名故事',
    author: '',
    createdAt: now,
    updatedAt: now,
    startSceneId: first.id,
    maxCallDepth: MIN_SUPPORTED_CALL_DEPTH,
    items: [],
    flags: [],
    initialInventory: {},
    initialFlags: [],
    subroutines: [],
    scenes: [first],
  };
}

/** 深拷贝工程并替换 updatedAt（编辑操作统一走它） */
export function withProject(project: StoryProject, mutate: (draft: StoryProject) => void): StoryProject {
  const clone = structuredClone(project);
  mutate(clone);
  clone.updatedAt = new Date().toISOString();
  return clone;
}

export function updateScene(
  project: StoryProject,
  sceneId: string,
  mutate: (scene: Scene) => void,
): StoryProject {
  return withProject(project, (draft) => {
    const scene = draft.scenes.find((s) => s.id === sceneId);
    if (scene) mutate(scene);
  });
}

export function updateChoice(
  project: StoryProject,
  sceneId: string,
  choiceId: string,
  mutate: (choice: Choice) => void,
): StoryProject {
  return updateScene(project, sceneId, (scene) => {
    const choice = scene.choices.find((c) => c.id === choiceId);
    if (choice) mutate(choice);
  });
}

/** 条件构造器的“新增子节点”默认值 */
export function defaultCondition(kind: Condition['kind']): Condition {
  switch (kind) {
    case 'flag':
      return { kind: 'flag', flag: '' };
    case 'cmp':
      return { kind: 'cmp', item: '', op: '>=', value: 0 };
    case 'local':
      return { kind: 'local', var: '' };
    case 'lcmp':
      return { kind: 'lcmp', var: '', op: '>=', value: 0 };
    case 'and':
      return { kind: 'and', children: [] };
    case 'or':
      return { kind: 'or', children: [] };
    case 'not':
      return { kind: 'not', child: { kind: 'flag', flag: '' } };
  }
}
