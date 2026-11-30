import { useMemo, useState } from 'react';
import { uid } from '../core/hash';
import { MIN_SUPPORTED_CALL_DEPTH } from '../core/engine';
import { computeExpansionStats } from '../core/subroutine';
import { emptyLocalVar, emptyScene, emptySubroutine } from '../state/projectFactory';
import type { LocalVarDef, StoryProject, SubroutineDef } from '../core/types';

interface Props {
  project: StoryProject;
  onChange: (next: StoryProject) => void;
  onLocateScene: (sceneId: string) => void;
}

/** 支线检查器：同时查看共享定义、调用点/调用链统计与两种发布形态的节点代价 */
export default function SubroutineInspector({ project, onChange, onLocateScene }: Props) {
  const stats = useMemo(() => computeExpansionStats(project), [project]);
  const [selectedId, setSelectedId] = useSelectedSub(project);
  const sub = project.subroutines.find((s) => s.id === selectedId) ?? null;

  const patch = (mutate: (p: StoryProject) => void) => {
    const clone = structuredClone(project);
    mutate(clone);
    clone.updatedAt = new Date().toISOString();
    onChange(clone);
  };

  const patchSub = (id: string, mutate: (s: SubroutineDef) => void) => {
    patch((p) => {
      const found = p.subroutines.find((x) => x.id === id);
      if (found) mutate(found);
    });
  };

  const addSubroutine = () => {
    // 新建支线时同时建好它的入口场景，保证入口一定属于本支线
    const entry = emptyScene(120 + Math.random() * 300, 560 + Math.random() * 200);
    const def = emptySubroutine(entry);
    entry.subroutineId = def.id;
    entry.title = `${def.name}·入口`;
    patch((p) => {
      p.scenes.push(entry);
      p.subroutines.push(def);
    });
    setSelectedId(def.id);
    onLocateScene(entry.id);
  };

  const deleteSubroutine = (id: string) => {
    const def = project.subroutines.find((x) => x.id === id);
    if (!def) return;
    if (!window.confirm(`删除支线「${def.name}」？其场景与所有调用它的选择会变成待修复的悬空引用（不会自动删除场景）。`)) return;
    patch((p) => {
      p.subroutines = p.subroutines.filter((x) => x.id !== id);
    });
    setSelectedId(null);
  };

  const addLocal = (type: LocalVarDef['type']) => {
    if (!sub) return;
    patchSub(sub.id, (s) => s.locals.push(emptyLocalVar(type)));
  };

  const subStats = stats.perSubroutine.find((x) => x.subroutineId === selectedId) ?? null;
  const callSites = stats.callSites.filter((c) => c.subroutineId === selectedId);

  return (
    <div className="stack">
      <div className="card">
        <h3>调用深度声明</h3>
        <div className="row">
          <label className="fixed" style={{ margin: 0 }}>最大调用深度（至少 {MIN_SUPPORTED_CALL_DEPTH} 层）</label>
          <input
            className="fixed"
            style={{ width: 100 }}
            type="number"
            min={MIN_SUPPORTED_CALL_DEPTH}
            value={project.maxCallDepth}
            onChange={(e) => patch((p) => { p.maxCallDepth = Math.floor(Number(e.target.value)); })}
          />
        </div>
        <div className="muted">
          进入会超过该深度的调用选择会在玩家界面被禁用并解释原因，且不会先扣除任何道具；直接与间接递归都受此界限约束。
        </div>
      </div>

      <div className="card">
        <div className="flex-between">
          <h3 style={{ margin: 0 }}>共享支线定义（{project.subroutines.length}）</h3>
          <button className="small-btn primary" onClick={addSubroutine}>+ 新支线</button>
        </div>
        {project.subroutines.length === 0 && <p className="muted">还没有支线。支线是一段可被多处复用的场景（如问路对话），出口可“返回本次来处”或“结束整篇”。</p>}
        <div className="stack" style={{ marginTop: 8 }}>
          {project.subroutines.map((s) => {
            const meta = stats.perSubroutine.find((x) => x.subroutineId === s.id);
            return (
              <div
                key={s.id}
                className={`choice-item ${selectedId === s.id ? 'selected' : ''}`}
                onClick={() => setSelectedId(s.id)}
              >
                <div className="flex-between">
                  <strong>{s.name}</strong>
                  <span className="pill info">{meta?.entries ?? 0} 处入口</span>
                </div>
                <div className="muted">
                  {meta?.sceneCount ?? 0} 个共享节点 · 局部变量 {s.locals.length} · 出口 {s.exits.length}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {sub && (
        <>
          <div className="card">
            <h3>支线属性 · {sub.name}</h3>
            <div className="stack">
              <div>
                <label>支线名称</label>
                <input value={sub.name} onChange={(e) => patchSub(sub.id, (s) => { s.name = e.target.value; })} />
              </div>
              <div>
                <label>入口场景（必须属于本支线）</label>
                <select
                  value={sub.entrySceneId}
                  onChange={(e) => patchSub(sub.id, (s) => { s.entrySceneId = e.target.value; })}
                >
                  {project.scenes
                    .filter((sc) => sc.subroutineId === sub.id)
                    .map((sc) => (
                      <option key={sc.id} value={sc.id}>{sc.title || sc.id}</option>
                    ))}
                </select>
              </div>
              <button className="small-btn danger" onClick={() => deleteSubroutine(sub.id)}>删除支线定义</button>
            </div>
          </div>

          <div className="card">
            <div className="flex-between">
              <h3 style={{ margin: 0 }}>本次调用内有效的局部变量（{sub.locals.length}）</h3>
              <span className="row" style={{ flex: '0 0 auto' }}>
                <button className="small-btn" onClick={() => addLocal('bool')}>+ 布尔</button>
                <button className="small-btn" onClick={() => addLocal('int')}>+ 整数</button>
              </span>
            </div>
            <div className="muted">只允许布尔或带整数上下界的值；进入调用时按初值建立，返回即销毁；嵌套调用的同名局部相互遮蔽。</div>
            {sub.locals.map((v) => (
              <div className="row" key={v.id} style={{ marginTop: 8 }}>
                <input
                  aria-label="局部变量名"
                  value={v.name}
                  onChange={(e) => patchSub(sub.id, (s) => { s.locals.find((x) => x.id === v.id)!.name = e.target.value; })}
                />
                <select
                  className="fixed"
                  style={{ width: 84 }}
                  value={v.type}
                  onChange={(e) =>
                    patchSub(sub.id, (s) => {
                      const def = s.locals.find((x) => x.id === v.id)!;
                      def.type = e.target.value as LocalVarDef['type'];
                      def.initial = def.type === 'bool' ? false : def.min;
                    })
                  }
                >
                  <option value="bool">布尔</option>
                  <option value="int">整数</option>
                </select>
                {v.type === 'int' && (
                  <>
                    <input
                      className="fixed"
                      style={{ width: 70 }}
                      type="number"
                      aria-label="下界"
                      value={v.min}
                      onChange={(e) => patchSub(sub.id, (s) => { s.locals.find((x) => x.id === v.id)!.min = Number(e.target.value); })}
                    />
                    <input
                      className="fixed"
                      style={{ width: 70 }}
                      type="number"
                      aria-label="上界"
                      value={v.max}
                      onChange={(e) => patchSub(sub.id, (s) => { s.locals.find((x) => x.id === v.id)!.max = Number(e.target.value); })}
                    />
                    <input
                      className="fixed"
                      style={{ width: 80 }}
                      type="number"
                      aria-label="初值"
                      value={Number(v.initial)}
                      onChange={(e) => patchSub(sub.id, (s) => { s.locals.find((x) => x.id === v.id)!.initial = Number(e.target.value); })}
                    />
                  </>
                )}
                {v.type === 'bool' && (
                  <label className="fixed" style={{ margin: 0, whiteSpace: 'nowrap' }}>
                    <input
                      type="checkbox"
                      style={{ width: 'auto', marginRight: 4 }}
                      checked={v.initial === true}
                      onChange={(e) => patchSub(sub.id, (s) => { s.locals.find((x) => x.id === v.id)!.initial = e.target.checked; })}
                    />
                    初值为真
                  </label>
                )}
                <button
                  className="small-btn danger fixed"
                  onClick={() => patchSub(sub.id, (s) => { s.locals = s.locals.filter((x) => x.id !== v.id); })}
                >
                  删
                </button>
              </div>
            ))}
          </div>

          <div className="card">
            <h3>出口（界面区分“返回”与“结束整篇”）</h3>
            {sub.exits.map((exit, idx) => (
              <div className="row" key={exit.id} style={{ marginBottom: 8 }}>
                <input
                  aria-label="出口说明"
                  value={exit.label}
                  onChange={(e) =>
                    patchSub(sub.id, (s) => { s.exits[idx].label = e.target.value; })
                  }
                />
                <select
                  className="fixed"
                  style={{ width: 130 }}
                  value={exit.kind}
                  onChange={(e) =>
                    patchSub(sub.id, (s) => {
                      s.exits[idx].kind = e.target.value as 'return' | 'finish';
                      if (e.target.value === 'return') s.exits[idx].endingSceneId = null;
                      else if (!s.exits[idx].endingSceneId) {
                        s.exits[idx].endingSceneId = project.scenes.find((sc) => sc.ending && sc.subroutineId === null)?.id ?? null;
                      }
                    })
                  }
                >
                  <option value="return">返回调用处</option>
                  <option value="finish">结束整篇</option>
                </select>
                {exit.kind === 'finish' && (
                  <select
                    className="fixed"
                    style={{ width: 160 }}
                    value={exit.endingSceneId ?? ''}
                    onChange={(e) => patchSub(sub.id, (s) => { s.exits[idx].endingSceneId = e.target.value; })}
                  >
                    <option value="">— 选主线结局 —</option>
                    {project.scenes.filter((sc) => sc.ending && sc.subroutineId === null).map((sc) => (
                      <option key={sc.id} value={sc.id}>{sc.title || sc.id}</option>
                    ))}
                  </select>
                )}
                <button
                  className="small-btn danger fixed"
                  onClick={() => patchSub(sub.id, (s) => { s.exits = s.exits.filter((x) => x.id !== exit.id); })}
                >
                  删
                </button>
              </div>
            ))}
            <div className="row">
              <button className="small-btn" onClick={() => patchSub(sub.id, (s) => s.exits.push({ id: uid('exit'), label: '新返回出口', kind: 'return', endingSceneId: null }))}>+ 返回出口</button>
              <button className="small-btn" onClick={() => patchSub(sub.id, (s) => s.exits.push({ id: uid('exit'), label: '新结束出口', kind: 'finish', endingSceneId: project.scenes.find((sc) => sc.ending && sc.subroutineId === null)?.id ?? null }))}>+ 结束出口</button>
            </div>
            <div className="muted">空返回栈不会被当作自动通关：主线场景上的“返回”选择会被校验拒绝、在玩家界面禁用。</div>
          </div>

          <div className="card">
            <h3>调用点与两种发布形态代价</h3>
            <table className="stats">
              <tbody>
                <tr><th>调用本支线的入口数</th><td>{subStats?.entries ?? 0}</td></tr>
                <tr><th>共享节点数（共享支线模式）</th><td>{subStats?.sceneCount ?? 0}</td></tr>
                <tr><th>按调用处展开的节点实例数（入口 × 节点）</th><td>{subStats?.expandedNodes ?? 0}</td></tr>
                <tr><th>需要保存的返回记录条数</th><td>{subStats?.entries ?? 0}</td></tr>
              </tbody>
            </table>
            <div className="muted" style={{ margin: '6px 0' }}>
              全工程：{stats.entryCount} 处调用入口 · 共享支线节点 {stats.sharedSceneCount} ·
              全展开实例 {stats.expandedInstanceCount} · 返回记录 {stats.returnRecordCount} ·
              单链并存帧上限 {stats.maxConcurrentFrames}
            </div>
            <div>
              <label>调用链（从哪些场景的哪个选择进入）</label>
              {callSites.length === 0 && <span className="muted">当前没有任何选择调用本支线。</span>}
              {callSites.map((c) => {
                const scene = project.scenes.find((sc) => sc.id === c.sceneId);
                const choice = scene?.choices.find((ch) => ch.id === c.choiceId);
                return (
                  <div className="choice-item" key={`${c.sceneId}/${c.choiceId}`} style={{ marginBottom: 6 }}>
                    <div className="flex-between">
                      <span>{scene?.title ?? c.sceneId} · {choice?.text ?? c.choiceId}</span>
                      <button className="small-btn" onClick={() => onLocateScene(c.sceneId)}>定位</button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/** 把选中的支线 id 保持在本组件内，随工程切换时回退到第一个 */
function useSelectedSub(project: StoryProject): [string | null, (id: string | null) => void] {
  const [id, setId] = useState<string | null>(project.subroutines[0]?.id ?? null);
  const valid = id && project.subroutines.some((s) => s.id === id) ? id : (project.subroutines[0]?.id ?? null);
  return [valid, setId];
}
