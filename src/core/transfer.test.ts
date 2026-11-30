import { describe, expect, it } from 'vitest';
import { createSampleStory } from './sampleStory';
import { publishProject } from './publish';
import { importProjectFromText, createSave, verifySaveLoadable } from './transfer';
import { applyChoice, initialState } from './engine';
import { checkSaveIntegrity } from './subroutine';
import { hasBlockingErrors } from './validation';

const EMPTY = { itemOps: [], setFlags: [], clearFlags: [], localOps: [] };

describe('发布与导入', () => {
  it('校验未通过时拒绝发布，错误解决后版本号递增', () => {
    const project = createSampleStory();
    // 制造一个悬空连线
    const forest = project.scenes.find((s) => s.id === 'forest')!;
    forest.choices.push({
      id: 'c_x',
      text: '坏选择',
      condition: null,
      effects: { ...EMPTY },
      kind: 'goto',
      target: 'not-exist',
    });
    const rejected = publishProject(project, [], new Date().toISOString());
    expect(rejected.ok).toBe(false);
    expect(rejected.errors.join(' ')).toContain('不存在的场景');

    forest.choices = forest.choices.filter((c) => c.id !== 'c_x');
    const v1 = publishProject(project, [], new Date().toISOString());
    expect(v1.ok).toBe(true);
    expect(v1.snapshot!.version).toBe(1);
    const v2 = publishProject(project, [1], new Date().toISOString());
    expect(v2.snapshot!.version).toBe(2);
    // 快照是深拷贝，改草稿不影响已发布内容
    project.title = '被改坏的标题';
    expect(v1.snapshot!.project.title).toBe('雾灯塔');
  });

  it('导入结构非法文件被拒绝', () => {
    const r1 = importProjectFromText('{not json');
    expect(r1.ok).toBe(false);
    const r2 = importProjectFromText(JSON.stringify({ format: 'wrong' }));
    expect(r2.ok).toBe(false);
    expect(r2.shapeErrors.join(' ')).toContain('格式标识不符');
  });

  it('导入缺引用的工程：可载入但带问题清单，且发布仍会被阻止', () => {
    const project = createSampleStory();
    // 删掉山洞场景：所有指向 cave 的连线立即悬空，cave 自身也变成悬空场景
    project.scenes = project.scenes.filter((s) => s.id !== 'cave');
    const outcome = importProjectFromText(JSON.stringify(project));
    expect(outcome.ok).toBe(true);
    expect(outcome.referenceIssues.length).toBeGreaterThan(0);
    expect(hasBlockingErrors([
      ...outcome.referenceIssues.map((m) => ({
        level: m.startsWith('[错误]') ? ('error' as const) : ('warning' as const),
        code: 'X',
        message: m,
      })),
    ])).toBe(true);
  });

  it('样例工程导出后可重新导入且零错误', () => {
    const text = JSON.stringify(createSampleStory());
    const outcome = importProjectFromText(text);
    expect(outcome.ok).toBe(true);
    expect(outcome.referenceIssues.filter((m) => m.startsWith('[错误]'))).toEqual([]);
  });

  it('旧版本工程（无支线字段）导入时自动归一化，不丢原有内容', () => {
    const legacy = createSampleStory();
    const raw = structuredClone(legacy) as unknown as Record<string, unknown>;
    delete raw.subroutines;
    delete raw.maxCallDepth;
    for (const sc of raw.scenes as Array<Record<string, unknown>>) {
      delete sc.subroutineId;
      for (const c of sc.choices as Array<Record<string, unknown>>) {
        delete c.kind;
        delete (c.effects as Record<string, unknown>).localOps;
      }
    }
    const outcome = importProjectFromText(JSON.stringify(raw));
    expect(outcome.ok).toBe(true);
    expect(outcome.project!.maxCallDepth).toBe(8);
    expect(outcome.project!.subroutines).toEqual([]);
    expect(outcome.project!.scenes.every((s) => s.subroutineId === null)).toBe(true);
    expect(outcome.project!.scenes.every((s) => s.choices.every((c) => c.kind === 'goto'))).toBe(true);
  });

  it('支线进行中的存档可精确恢复，损坏存档只报不可恢复', () => {
    const project = createSampleStory();
    const snapshot = publishProject(project, [], new Date().toISOString()).snapshot!;
    let s = initialState(project);
    s = applyChoice(project, s, 'c_ask_village').state;
    s = applyChoice(project, s, 'c_sub_to_hint').state; // 置局部 know_way + 全局 got_directions
    const save = createSave(snapshot, s, [], '支线中', new Date().toISOString());
    expect(verifySaveLoadable(save, snapshot).ok).toBe(true);

    // 丢掉调用栈帧 → 不可恢复
    const broken = structuredClone(save);
    broken.state.callStack = [];
    const check = checkSaveIntegrity(project, broken.state);
    expect(check.ok).toBe(false);
    expect(verifySaveLoadable(broken, snapshot).ok).toBe(false);
  });
});
