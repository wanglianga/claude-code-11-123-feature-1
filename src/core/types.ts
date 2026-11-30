// 互动故事工程的核心数据模型。
// 设计原则：一切逻辑都是声明式数据（条件 AST + 效果列表），不存在任何可执行脚本。

export type ItemId = string;
export type FlagId = string;
export type SceneId = string;
export type ChoiceId = string;
export type SubroutineId = string;
export type LocalVarId = string;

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
 * 支线局部变量声明：与全局物品同构地限定取值域——
 *  - bool：布尔
 *  - int ：整数，显式上下界 [min, max]
 * 局部变量只在“本次调用”内有效，随调用帧建立、随返回销毁；同名局部变量在嵌套调用间相互遮蔽。
 */
export interface LocalVarDef {
  id: LocalVarId;
  name: string;
  type: 'bool' | 'int';
  /** type=int 时生效的整数上下界；bool 时忽略 */
  min: number;
  max: number;
  /** 进入本次调用时的初始值：布尔为 true/false，整数为 [min,max] 内整数 */
  initial: number | boolean;
}

/**
 * 条件 AST —— 仅允许以下原子与组合：
 *  - flag ：全局布尔标记为真
 *  - cmp ：全局物品数量与整数常量比较
 *  - local：支线局部布尔变量为真（仅在所属支线的场景内合法）
 *  - lcmp：支线局部整数变量与整数常量比较（仅在所属支线的场景内合法）
 *  - and / or / not：与或非
 * 不含变量引用、函数调用或任何脚本。
 */
export type Condition =
  | { kind: 'flag'; flag: FlagId }
  | { kind: 'cmp'; item: ItemId; op: CompareOp; value: number }
  | { kind: 'local'; var: LocalVarId }
  | { kind: 'lcmp'; var: LocalVarId; op: CompareOp; value: number }
  | { kind: 'and'; children: Condition[] }
  | { kind: 'or'; children: Condition[] }
  | { kind: 'not'; child: Condition };

export type CompareOp = '>=' | '<=' | '==' | '>' | '<';

/** 单次物品增减操作；同一物品可出现多次，应用前先合计 */
export interface ItemOp {
  item: ItemId;
  delta: number;
}

/**
 * 局部变量写操作：
 *  - bool：value 为 boolean，置真/置假
 *  - int ：value 为整数增量，应用前先合计并核对 [min,max]
 */
export interface LocalOp {
  var: LocalVarId;
  /** bool 用 true/false；int 用整数增量 */
  value: number | boolean;
}

/** 选择的效果：全局物品增减 + 全局标记置真/置假 + 支线局部变量写，全部声明式 */
export interface Effect {
  itemOps: ItemOp[];
  setFlags: FlagId[];
  clearFlags: FlagId[];
  /** 仅在支线场景的选择上合法；引用所属支线声明的局部变量 */
  localOps: LocalOp[];
}

/** 选择的连线/控制类型 */
export type ChoiceKind = 'goto' | 'call' | 'return' | 'finish';

export interface Choice {
  id: ChoiceId;
  text: string;
  /** null 表示无条件选项 */
  condition: Condition | null;
  effects: Effect;
  /**
   * 连线语义：
   *  - goto  ：普通跳转，target 为场景 id
   *  - call  ：调用支线，target 为支线 id（进入其入口场景）
   *  - return：支线出口“返回调用处”，target 忽略（运行时弹栈）
   *  - finish：支线出口“明确结束整篇”，target 为结局场景 id
   */
  kind: ChoiceKind;
  target: SceneId | SubroutineId;
}

export interface Scene {
  id: SceneId;
  title: string;
  text: string;
  x: number;
  y: number;
  /** 结局场景：不再提供任何可执行选择 */
  ending: boolean;
  /** null 表示主线场景；否则该场景归属此支线（局部变量的作用域即其所属支线的全部场景） */
  subroutineId: SubroutineId | null;
  choices: Choice[];
}

/** 支线出口的语义分类，用于界面区分“返回”与“结束整篇” */
export type ExitKind = 'return' | 'finish';

export interface SubroutineExit {
  id: string;
  label: string;
  kind: ExitKind;
  /** kind=finish 时指向的结局场景；return 时忽略 */
  endingSceneId: SceneId | null;
}

/**
 * 支线（可复用的问路对话等）定义：
 * 一段独立场景集合，可被任意多个“调用选择”复用；出口要么返回本次调用处，要么明确结束整篇。
 */
export interface SubroutineDef {
  id: SubroutineId;
  name: string;
  /** 入口场景 id，必须属于本支线 */
  entrySceneId: SceneId;
  /** 本次调用内有效的局部变量；类型仅为布尔或带整数上下界的值 */
  locals: LocalVarDef[];
  /** 出口声明，仅用于作者界面与校验的可读性；运行时以选择的 return/finish 为准 */
  exits: SubroutineExit[];
}

/**
 * 一次支线调用在运行时保存的栈帧：
 * 返回场景（本次调用处所在场景）+ 调用点选择 id + 进入时的局部变量快照。
 */
export interface CallFrame {
  subroutineId: SubroutineId;
  /** 本次调用结束后应回到的场景（调用选择所在的场景） */
  returnSceneId: SceneId;
  /** 触发本次调用的选择 id，便于历程与调用链核对“从哪一处进入” */
  viaChoiceId: ChoiceId;
  /** 进入时建立的局部变量值；返回即丢弃 */
  locals: Record<LocalVarId, number | boolean>;
}

export interface StoryProject {
  format: 'branchwork-story/v1';
  id: string;
  title: string;
  author: string;
  createdAt: string;
  updatedAt: string;
  startSceneId: SceneId | null;
  /** 作品声明的最大调用深度；至少支持到 8 层，运行时进入会超限时禁用调用选择 */
  maxCallDepth: number;
  items: ItemDef[];
  flags: FlagDef[];
  initialInventory: Record<ItemId, number>;
  initialFlags: FlagId[];
  subroutines: SubroutineDef[];
  scenes: Scene[];
}

/** 完整玩家状态：当前场景 + 布尔标记集合 + 各物品数量 + 支线调用栈（含局部变量） */
export interface StoryState {
  sceneId: SceneId;
  flags: FlagId[];
  inventory: Record<ItemId, number>;
  /** 栈顶为当前正在执行的支线调用；主线状态下为空数组 */
  callStack: CallFrame[];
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
  /** 这一步的控制语义，历程/回放据此区分调用、返回与结束整篇 */
  kind: ChoiceKind;
  /** call 步骤记录进入的支线；return/finish 记录离开的支线，便于核对调用链 */
  subroutineId: SubroutineId | null;
  /** return 步骤实际回到的场景；finish 步骤落到的结局场景 */
  resolvedSceneId?: SceneId;
}

/** 存档：绑定作品快照 + 完整玩家状态（含调用栈与各帧局部变量） */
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
  kind: ChoiceKind;
  subroutineId: SubroutineId | null;
  resolvedSceneId?: SceneId;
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
  subroutineId?: SubroutineId;
}

/** 调用选择在当前状态下的可用性描述：不可用时带禁用原因（如深度将超限） */
export interface ChoiceAvailability {
  choice: Choice;
  available: boolean;
  /** 不可用原因；available=true 时为 null */
  reason: string | null;
}
