// 互动故事工程的核心数据模型。
// 设计原则：一切逻辑都是声明式数据（条件 AST + 效果列表），不存在任何可执行脚本。

export type ItemId = string;
export type FlagId = string;
export type SceneId = string;
export type ChoiceId = string;

/** 物品声明：整数数量，带显式上限 */
export interface ItemDef {
  id: ItemId;
  name: string;
  /** 声明式整数上限，必须为正整数；运行时数量恒满足 0 <= n <= max */
  max: number;
}

/** 布尔标记声明 */
export interface FlagDef {
  id: FlagId;
  name: string;
}

/**
 * 条件 AST —— 仅允许三种原子与三种组合：
 *  - flag：布尔标记为真
 *  - cmp ：物品数量与整数常量比较
 *  - and / or / not：与或非
 * 不含变量引用、函数调用或任何脚本。
 */
export type Condition =
  | { kind: 'flag'; flag: FlagId }
  | { kind: 'cmp'; item: ItemId; op: CompareOp; value: number }
  | { kind: 'and'; children: Condition[] }
  | { kind: 'or'; children: Condition[] }
  | { kind: 'not'; child: Condition };

export type CompareOp = '>=' | '<=' | '==' | '>' | '<';

/** 单次物品增减操作；同一物品可出现多次，应用前先合计 */
export interface ItemOp {
  item: ItemId;
  delta: number;
}

/** 选择的效果：物品增减 + 标记置真/置假，全部声明式 */
export interface Effect {
  itemOps: ItemOp[];
  setFlags: FlagId[];
  clearFlags: FlagId[];
}

export interface Choice {
  id: ChoiceId;
  text: string;
  /** null 表示无条件选项 */
  condition: Condition | null;
  effects: Effect;
  target: SceneId;
}

export interface Scene {
  id: SceneId;
  title: string;
  text: string;
  x: number;
  y: number;
  /** 结局场景：不再提供任何可执行选择 */
  ending: boolean;
  choices: Choice[];
}

export interface StoryProject {
  format: 'branchwork-story/v1';
  id: string;
  title: string;
  author: string;
  createdAt: string;
  updatedAt: string;
  startSceneId: SceneId | null;
  items: ItemDef[];
  flags: FlagDef[];
  initialInventory: Record<ItemId, number>;
  initialFlags: FlagId[];
  scenes: Scene[];
}

/** 完整玩家状态：当前场景 + 布尔标记集合 + 各物品数量 */
export interface StoryState {
  sceneId: SceneId;
  flags: FlagId[];
  inventory: Record<ItemId, number>;
}

/** 发布快照：不可变，草稿再怎么改都不影响已发布作品 */
export interface StorySnapshot {
  format: 'branchwork-snapshot/v1';
  snapshotId: string;
  projectId: string;
  title: string;
  publishedAt: string;
  version: number;
  /** 对工程内容计算的哈希，存档据此绑定快照 */
  contentHash: string;
  project: StoryProject;
}

/** 玩家走的一步（用于回放与存档历史） */
export interface PlayStep {
  sceneId: SceneId;
  choiceId: ChoiceId;
  choiceText: string;
  /** 在旧状态下求值的条件 */
  conditionText: string | null;
  conditionPassed: boolean;
  /** 实际生效的效果摘要 */
  effectTexts: string[];
  nextSceneId: SceneId;
}

/** 存档：绑定作品快照 + 完整玩家状态 */
export interface SaveSlot {
  format: 'branchwork-save/v1';
  saveId: string;
  snapshotId: string;
  projectId: string;
  contentHash: string;
  storyTitle: string;
  label: string;
  savedAt: string;
  state: StoryState;
  history: PlayStep[];
}

/** 验证搜索产出的路线一步 */
export interface RouteStep {
  sceneId: SceneId;
  choiceId: ChoiceId;
  choiceText: string;
  conditionText: string | null;
  effectTexts: string[];
  nextSceneId: SceneId;
}

export type SearchAlgorithm = 'BFS' | 'IDDFS';

export interface SearchStats {
  algorithm: SearchAlgorithm;
  /** 累计展开的状态数 */
  expanded: number;
  /** 搜索过程中同时保存的峰值状态数 */
  peakStored: number;
  /** 去重后见过的完整状态数 */
  visitedStates: number;
  depthReached: number;
  budget: number;
  budgetUsed: number;
  /** 因预算耗尽而提前停止 */
  truncated: boolean;
  /** IDDFS 每个深度限制轮次的展开数（展示重复走浅层的代价）；BFS 为空 */
  depthRounds: number[];
}

export interface SearchResult {
  reachable: boolean;
  truncated: boolean;
  depth: number | null;
  route: RouteStep[] | null;
  stats: SearchStats;
  message: string;
}

export interface ValidationIssue {
  level: 'error' | 'warning';
  code: string;
  message: string;
  sceneId?: SceneId;
  choiceId?: ChoiceId;
}
