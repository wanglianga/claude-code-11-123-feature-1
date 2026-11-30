import type { Choice, Scene, StoryProject } from '../core/types';
import { conditionToText } from '../core/condition';
import { emptyChoice, callChoice, returnChoice, finishChoice } from '../state/projectFactory';
import ConditionBuilder from './ConditionBuilder';
import EffectsEditor from './EffectsEditor';

interface Props {
  project: StoryProject;
  scene: Scene;
  selectedChoiceId: string | null;
  onSelectChoice: (choiceId: string | null) => void;
  onChange: (next: StoryProject) => void;
}

const KIND_LABEL: Record<Choice['kind'], string> = {
  goto: '普通跳转',
  call: '调用支线',
  return: '返回调用处',
  finish: '结束整篇',
};

export default function SceneInspector({
  project,
  scene,
  selectedChoiceId,
  onSelectChoice,
  onChange,
}: Props) {
  const subroutine = scene.subroutineId
    ? project.subroutines.find((s) => s.id === scene.subroutineId) ?? null
    : null;

  const patchScene = (mutate: (s: Scene) => void) => {
    onChange({
      ...project,
      scenes: project.scenes.map((s) => {
        if (s.id !== scene.id) return s;
        const clone = structuredClone(s);
        mutate(clone);
        return clone;
      }),
      updatedAt: new Date().toISOString(),
    });
  };

  const patchChoice = (choiceId: string, mutate: (c: Choice) => void) => {
    patchScene((s) => {
      const c = s.choices.find((x) => x.id === choiceId);
      if (c) mutate(c);
    });
  };

  const addChoice = (kind: Choice['kind'] = 'goto') => {
    let choice: Choice;
    if (kind === 'call') {
      choice = callChoice(project.subroutines[0]?.id ?? '');
    } else if (kind === 'return') {
      choice = returnChoice();
    } else if (kind === 'finish') {
      const ending = project.scenes.find((s) => s.ending && s.subroutineId === null)?.id ?? '';
      choice = finishChoice(ending);
    } else {
      const sibling = project.scenes.find((s) => s.id !== scene.id);
      choice = emptyChoice(sibling?.id ?? scene.id);
    }
    patchScene((s) => s.choices.push(choice));
    onSelectChoice(choice.id);
  };

  const deleteScene = () => {
    if (!window.confirm(`删除场景「${scene.title}」？指向它的连线会变成悬空连线。`)) return;
    onChange({
      ...project,
      scenes: project.scenes.filter((s) => s.id !== scene.id),
      startSceneId: project.startSceneId === scene.id ? null : project.startSceneId,
      updatedAt: new Date().toISOString(),
    });
    onSelectChoice(null);
  };

  const setOwnership = (subroutineId: string | null) => {
    patchScene((s) => { s.subroutineId = subroutineId; });
  };

  const selected = scene.choices.find((c) => c.id === selectedChoiceId) ?? null;

  const targetText = (c: Choice): string => {
    if (c.kind === 'call') {
      return `支线「${project.subroutines.find((s) => s.id === c.target)?.name ?? c.target}」`;
    }
    if (c.kind === 'return') return '返回本次调用处';
    if (c.kind === 'finish') {
      return `结束 → ${project.scenes.find((s) => s.id === c.target)?.title ?? c.target}`;
    }
    return project.scenes.find((s) => s.id === c.target)?.title ?? c.target;
  };

  // 普通跳转允许的目标：主线场景只能去主线；支线场景只能去本支线
  const gotoTargets = project.scenes.filter((s) =>
    subroutine ? s.subroutineId === subroutine.id : s.subroutineId === null,
  );
  const mainEndings = project.scenes.filter((s) => s.ending && s.subroutineId === null);

  return (
    <div className="stack">
      <div className="card">
        <h3>场景属性</h3>
        <div className="stack">
          <div>
            <label>标题</label>
            <input value={scene.title} onChange={(e) => patchScene((s) => { s.title = e.target.value; })} />
          </div>
          <div>
            <label>正文（玩家看到的场景文字）</label>
            <textarea rows={5} value={scene.text} onChange={(e) => patchScene((s) => { s.text = e.target.value; })} />
          </div>
          <div>
            <label>场景归属（决定局部变量作用域与可连线范围）</label>
            <select value={scene.subroutineId ?? ''} onChange={(e) => setOwnership(e.target.value || null)}>
              <option value="">主线</option>
              {project.subroutines.map((s) => (
                <option key={s.id} value={s.id}>支线：{s.name}</option>
              ))}
            </select>
          </div>
          <div className="row">
            <label className="fixed" style={{ margin: 0 }}>
              <input
                type="checkbox"
                style={{ width: 'auto', marginRight: 6 }}
                checked={scene.ending}
                onChange={(e) => patchScene((s) => { s.ending = e.target.checked; })}
              />
              结局场景（不再提供选择；结局只能在主线）
            </label>
          </div>
          <div className="row">
            <button
              className="small-btn"
              disabled={project.startSceneId === scene.id}
              onClick={() => onChange({ ...project, startSceneId: scene.id, updatedAt: new Date().toISOString() })}
            >
              {project.startSceneId === scene.id ? '★ 已是起点' : '设为起点'}
            </button>
            <button className="small-btn danger" onClick={deleteScene}>删除场景</button>
          </div>
          <div className="muted">
            画布坐标 ({Math.round(scene.x)}, {Math.round(scene.y)})，可直接在左侧拖拽节点；拖节点右侧圆点到另一节点可连线。
          </div>
        </div>
      </div>

      <div className="card">
        <div className="flex-between">
          <h3 style={{ margin: 0 }}>选择与连线（{scene.choices.length}）</h3>
          <span className="row" style={{ flex: '0 0 auto' }}>
            <button className="small-btn" disabled={scene.ending} onClick={() => addChoice('goto')}>+ 跳转</button>
            {subroutine ? (
              <>
                <button className="small-btn" disabled={scene.ending} onClick={() => addChoice('return')}>+ 返回出口</button>
                <button className="small-btn" disabled={scene.ending} onClick={() => addChoice('finish')}>+ 结束出口</button>
              </>
            ) : (
              <button className="small-btn" disabled={scene.ending || project.subroutines.length === 0} onClick={() => addChoice('call')}>+ 调用支线</button>
            )}
          </span>
        </div>
        {scene.ending && <p className="muted">结局场景的选择不会对玩家显示。</p>}
        {subroutine && <p className="muted">当前在支线「{subroutine.name}」内：可走向本支线场景、返回调用处或结束整篇；调用其他支线可在选择详情里切换类型。</p>}
        <div className="stack" style={{ marginTop: 8 }}>
          {scene.choices.map((c) => (
            <div
              key={c.id}
              className={`choice-item ${selectedChoiceId === c.id ? 'selected' : ''}`}
              onClick={() => onSelectChoice(c.id)}
            >
              <div className="flex-between">
                <strong>{c.text || '（未命名选择）'}</strong>
                <span className="pill info">{KIND_LABEL[c.kind]}</span>
                <button
                  className="small-btn danger"
                  onClick={(e) => {
                    e.stopPropagation();
                    patchScene((s) => {
                      s.choices = s.choices.filter((x) => x.id !== c.id);
                    });
                    if (selectedChoiceId === c.id) onSelectChoice(null);
                  }}
                >
                  删
                </button>
              </div>
              <div className="muted">
                条件：{conditionToText(c.condition)} · 去向：{targetText(c)}
              </div>
            </div>
          ))}
          {scene.choices.length === 0 && <span className="muted">暂无选择。</span>}
        </div>
      </div>

      {selected && (
        <div className="card">
          <h3>选择详情</h3>
          <div className="stack">
            <div>
              <label>选项文字</label>
              <input
                value={selected.text}
                onChange={(e) => patchChoice(selected.id, (c) => { c.text = e.target.value; })}
              />
            </div>
            <div>
              <label>控制类型</label>
              <select
                value={selected.kind}
                onChange={(e) =>
                  patchChoice(selected.id, (c) => {
                    const kind = e.target.value as Choice['kind'];
                    c.kind = kind;
                    if (kind === 'return') c.target = '';
                    if (kind === 'call') c.target = project.subroutines[0]?.id ?? '';
                    if (kind === 'finish') c.target = mainEndings[0]?.id ?? '';
                    if (kind === 'goto') c.target = gotoTargets[0]?.id ?? '';
                  })
                }
              >
                <option value="goto">普通跳转（goto）</option>
                <option value="call">调用支线（call）</option>
                {subroutine && <option value="return">返回调用处（return）</option>}
                {subroutine && <option value="finish">结束整篇（finish）</option>}
              </select>
            </div>

            {selected.kind === 'goto' && (
              <div>
                <label>连线目标场景{subroutine ? '（限本支线）' : '（限主线；进支线请用调用）'}</label>
                <select
                  value={selected.target}
                  onChange={(e) => patchChoice(selected.id, (c) => { c.target = e.target.value; })}
                >
                  {gotoTargets.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.title || s.id}{s.ending ? '（结局）' : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {selected.kind === 'call' && (
              <div>
                <label>调用的支线（进入会保存本次返回场景与局部变量）</label>
                <select
                  value={selected.target}
                  onChange={(e) => patchChoice(selected.id, (c) => { c.target = e.target.value; })}
                >
                  {project.subroutines.length === 0 && <option value="">（还没有支线定义）</option>}
                  {project.subroutines.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
                <div className="muted">深度已达 {project.maxCallDepth} 层时，该选择在玩家界面禁用并解释，不会先扣道具。</div>
              </div>
            )}

            {selected.kind === 'return' && (
              <div className="muted">返回目标在运行时由调用栈决定：同一支线从不同入口进入，会各自回到本次调用处，无需手工指定。</div>
            )}

            {selected.kind === 'finish' && (
              <div>
                <label>结束整篇 → 主线结局</label>
                <select
                  value={selected.target}
                  onChange={(e) => patchChoice(selected.id, (c) => { c.target = e.target.value; })}
                >
                  {mainEndings.length === 0 && <option value="">（还没有主线结局场景）</option>}
                  {mainEndings.map((s) => (
                    <option key={s.id} value={s.id}>{s.title || s.id}</option>
                  ))}
                </select>
                <div className="muted">结束整篇会清空调用栈并落到该结局；与“返回”在界面上明确区分。</div>
              </div>
            )}

            <div>
              <label>显示条件（先按旧状态判断，不成立则玩家看不到该选项）</label>
              <ConditionBuilder
                condition={selected.condition}
                project={project}
                subroutine={subroutine}
                onChange={(next) => patchChoice(selected.id, (c) => { c.condition = next; })}
              />
            </div>
            <div>
              <label>效果（全部校验通过后才会同时应用；支线可写本次调用的局部变量）</label>
              <EffectsEditor
                effect={selected.effects}
                project={project}
                subroutine={subroutine}
                onChange={(next) => patchChoice(selected.id, (c) => { c.effects = next; })}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
