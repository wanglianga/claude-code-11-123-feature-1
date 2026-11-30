import type { Effect, LocalOp, StoryProject, SubroutineDef } from '../core/types';

interface Props {
  effect: Effect;
  project: StoryProject;
  /** 当前编辑场景所属支线；非空时才允许编辑局部变量写 */
  subroutine: SubroutineDef | null;
  onChange: (next: Effect) => void;
}

/** 效果编辑：全局物品整数增减、全局标记置真/置假，以及支线局部变量写（仅支线场景） */
export default function EffectsEditor({ effect, project, subroutine, onChange }: Props) {
  const setItemOps = (itemOps: Effect['itemOps']) => onChange({ ...effect, itemOps });
  const setFlags = (setFlags: string[]) => onChange({ ...effect, setFlags });
  const clearFlags = (clearFlags: string[]) => onChange({ ...effect, clearFlags });
  const setLocalOps = (localOps: LocalOp[]) => onChange({ ...effect, localOps });

  const toggleSet = (list: string[], id: string, commit: (v: string[]) => void) => {
    commit(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  };

  const locals = subroutine?.locals ?? [];

  return (
    <div className="stack">
      <div>
        <label>物品增减（同一物品可写多行，执行时先合计再核 [0, 上限]）</label>
        {effect.itemOps.map((op, idx) => (
          <div className="row" key={idx} style={{ marginBottom: 6 }}>
            <select
              value={op.item}
              onChange={(e) =>
                setItemOps(effect.itemOps.map((o, i) => (i === idx ? { ...o, item: e.target.value } : o)))
              }
            >
              <option value="">— 物品 —</option>
              {project.items.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}（0~{item.max}）
                </option>
              ))}
            </select>
            <input
              className="fixed"
              style={{ width: 90 }}
              type="number"
              value={op.delta}
              onChange={(e) =>
                setItemOps(
                  effect.itemOps.map((o, i) => (i === idx ? { ...o, delta: Number(e.target.value) } : o)),
                )
              }
              aria-label="增减量（正为获得，负为失去）"
            />
            <button
              className="small-btn danger fixed"
              onClick={() => setItemOps(effect.itemOps.filter((_, i) => i !== idx))}
            >
              删
            </button>
          </div>
        ))}
        <button
          className="small-btn"
          onClick={() => setItemOps([...effect.itemOps, { item: project.items[0]?.id ?? '', delta: 1 }])}
        >
          + 一行物品变化
        </button>
      </div>

      <div>
        <label>标记置真（执行后为真）</label>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          {project.flags.length === 0 && <span className="muted">尚未声明标记</span>}
          {project.flags.map((f) => (
            <button
              key={f.id}
              className={`small-btn ${effect.setFlags.includes(f.id) ? 'primary' : ''}`}
              onClick={() => toggleSet(effect.setFlags, f.id, setFlags)}
            >
              {f.name}
            </button>
          ))}
        </div>
      </div>

      <div>
        <label>标记置假（执行后为假）</label>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          {project.flags.length === 0 && <span className="muted">尚未声明标记</span>}
          {project.flags.map((f) => (
            <button
              key={f.id}
              className={`small-btn ${effect.clearFlags.includes(f.id) ? 'primary' : ''}`}
              onClick={() => toggleSet(effect.clearFlags, f.id, clearFlags)}
            >
              {f.name}
            </button>
          ))}
        </div>
        {effect.setFlags.some((f) => effect.clearFlags.includes(f)) && (
          <span className="pill err" style={{ marginTop: 6 }}>
            存在同一标记同时置真与置假，发布将被阻止
          </span>
        )}
      </div>

      {subroutine ? (
        <div>
          <label>支线局部变量写（只在本次调用内有效，返回即丢弃；同名局部在嵌套调用间相互遮蔽）</label>
          {effect.localOps.map((op, idx) => {
            const def = locals.find((v) => v.id === op.var);
            return (
              <div className="row" key={idx} style={{ marginBottom: 6 }}>
                <select
                  value={op.var}
                  onChange={(e) =>
                    setLocalOps(effect.localOps.map((o, i) => (i === idx ? { ...o, var: e.target.value } : o)))
                  }
                >
                  <option value="">— 局部变量 —</option>
                  {locals.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}{v.type === 'int' ? `（${v.min}~${v.max}）` : '（布尔）'}
                    </option>
                  ))}
                </select>
                {def?.type === 'bool' ? (
                  <select
                    className="fixed"
                    style={{ width: 100 }}
                    value={String(op.value)}
                    onChange={(e) =>
                      setLocalOps(
                        effect.localOps.map((o, i) =>
                          i === idx ? { ...o, value: e.target.value === 'true' } : o,
                        ),
                      )
                    }
                  >
                    <option value="true">置真</option>
                    <option value="false">置假</option>
                  </select>
                ) : (
                  <input
                    className="fixed"
                    style={{ width: 100 }}
                    type="number"
                    value={typeof op.value === 'number' ? op.value : 0}
                    onChange={(e) =>
                      setLocalOps(
                        effect.localOps.map((o, i) =>
                          i === idx ? { ...o, value: Number(e.target.value) } : o,
                        ),
                      )
                    }
                    aria-label="整数增量（先合计再核上下界）"
                  />
                )}
                <button
                  className="small-btn danger fixed"
                  onClick={() => setLocalOps(effect.localOps.filter((_, i) => i !== idx))}
                >
                  删
                </button>
              </div>
            );
          })}
          <button
            className="small-btn"
            onClick={() => {
              const first = locals[0];
              setLocalOps([
                ...effect.localOps,
                first
                  ? { var: first.id, value: first.type === 'bool' ? true : 1 }
                  : { var: '', value: 0 },
              ]);
            }}
          >
            + 一行局部变量变化
          </button>
          {locals.length === 0 && <span className="muted">本支线还没有声明局部变量。</span>}
        </div>
      ) : (
        <div className="muted">主线场景不能写支线局部变量；进入支线场景后才会出现该编辑区。</div>
      )}
    </div>
  );
}
