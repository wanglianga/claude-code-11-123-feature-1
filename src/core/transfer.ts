// 工程 JSON 的导出/导入：导出的工程能在新浏览器存储里重新打开，全程不依赖远端服务。
// 导入分两层把关：结构体检（validateProjectShape，内部对旧版本字段做归一化）+ 引用体检（validateProject）。
// 读档除了绑定快照，还做调用栈/局部变量完整性体检：缺帧或版本不符只报不可恢复，绝不拼接另一版本支线。

import { validateProject, validateProjectShape } from './validation';
import { checkSaveIntegrity } from './subroutine';
import { uid } from './hash';
import type { SaveSlot, StoryProject, StorySnapshot, StoryState } from './types';

export interface ImportOutcome {
  ok: boolean;
  project?: StoryProject;
  shapeErrors: string[];
  referenceIssues: string[];
}

export function exportProjectFile(project: StoryProject): void {
  const blob = new Blob([JSON.stringify(project, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const safe = project.title.replace(/[\\/:*?"<>|\s]+/g, '_') || 'story';
  a.download = `${safe}.branchwork.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/** 解析并体检导入文件；缺引用等问题原样返回，由 UI 决定是否仍允许载入修订 */
export function importProjectFromText(text: string): ImportOutcome {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    return { ok: false, shapeErrors: [`JSON 解析失败：${(err as Error).message}`], referenceIssues: [] };
  }
  const shapeErrors = validateProjectShape(raw);
  if (shapeErrors.length > 0) {
    return { ok: false, shapeErrors, referenceIssues: [] };
  }
  const project = raw as StoryProject;
  // 重新生成本地 id，避免与浏览器里已有草稿主键冲突；其余内容保持原样
  project.id = uid('proj');
  const issues = validateProject(project);
  const referenceIssues = issues.map((i) => `[${i.level === 'error' ? '错误' : '警告'}] ${i.message}`);
  // 结构合法即允许载入（含引用问题也可载入，方便作者在编辑器里修），错误清单同时给出
  return { ok: true, project, shapeErrors: [], referenceIssues };
}

/** 新建存档：绑定作品快照与完整玩家状态（含调用栈与各帧局部变量） */
export function createSave(
  snapshot: StorySnapshot,
  state: StoryState,
  history: SaveSlot['history'],
  label: string,
  nowIso: string,
): SaveSlot {
  return {
    format: 'branchwork-save/v1',
    saveId: uid('save'),
    snapshotId: snapshot.snapshotId,
    projectId: snapshot.projectId,
    contentHash: snapshot.contentHash,
    storyTitle: snapshot.title,
    label,
    savedAt: nowIso,
    state: structuredClone(state),
    history: structuredClone(history),
  };
}

/** 读取存档前核对快照绑定：哈希不一致（改稿/错配快照）时拒绝 */
export function verifySaveBinding(save: SaveSlot, snapshot: StorySnapshot): boolean {
  return (
    save.snapshotId === snapshot.snapshotId &&
    save.projectId === snapshot.projectId &&
    save.contentHash === snapshot.contentHash
  );
}

export type SaveLoadCheck = { ok: true } | { ok: false; reason: string };

/**
 * 读档前的完整把关：先核对快照绑定，再在“本快照”上体检调用栈与局部变量。
 * 任一不过都只返回不可恢复原因，调用方不得自行修补或拼接其他版本的支线。
 */
export function verifySaveLoadable(save: SaveSlot, snapshot: StorySnapshot): SaveLoadCheck {
  if (!verifySaveBinding(save, snapshot)) {
    return { ok: false, reason: '存档与当前快照不匹配（快照 id 或内容哈希不一致），拒绝读取' };
  }
  const integrity = checkSaveIntegrity(snapshot.project, save.state);
  if (!integrity.ok) return integrity;
  return { ok: true };
}
