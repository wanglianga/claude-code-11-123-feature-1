import type { StoryProject, StorySnapshot } from '../core/types';
import { contentHash } from '../core/hash';
import { computeExpansionStats } from '../core/subroutine';
import { exportProjectFile } from '../core/transfer';

interface Props {
  project: StoryProject;
  snapshots: StorySnapshot[];
  onPublish: () => void;
  onPlay: (snapshotId: string) => void;
}

export default function PublishView({ project, snapshots, onPublish, onPlay }: Props) {
  const mine = snapshots.filter((s) => s.projectId === project.id);
  const draftHash = contentHash(project);
  const stats = computeExpansionStats(project);

  return (
    <div className="full-height" style={{ maxWidth: 880, margin: '0 auto', width: '100%' }}>
      <div className="card">
        <h3>发布机制</h3>
        <p className="muted">
          发布时会把当前草稿深拷贝冻结为<strong>不可变快照</strong>，单独存入 IndexedDB。
          之后继续修改草稿不会影响任何已发布作品，也不会影响玩家存档；存档同时绑定快照 id 与内容哈希。
        </p>
        <div className="row">
          <button className="primary" onClick={onPublish}>发布新快照（版本号自动 +1）</button>
          <button onClick={() => exportProjectFile(project)}>导出工程 JSON（可在新浏览器存储重新打开）</button>
        </div>
        <div className="mono muted" style={{ marginTop: 8 }}>当前草稿内容哈希：{draftHash}</div>
      </div>

      <div className="card" style={{ marginTop: 14 }}>
        <h3>支线复用与发布展开统计</h3>
        <p className="muted">
          运行时采用“共享支线 + 返回栈”：节点少，存档/返回时精确恢复每帧的返回场景与局部变量。
          下表同时给出“按调用处展开”的节点实例代价，便于核对两种发布形态。
        </p>
        <table className="stats">
          <tbody>
            <tr><th>共享支线定义数</th><td>{stats.subroutineCount}</td></tr>
            <tr><th>调用入口（调用选择）总数</th><td>{stats.entryCount}</td></tr>
            <tr><th>共享支线节点数</th><td>{stats.sharedSceneCount}</td></tr>
            <tr><th>若按调用处展开的节点实例总数</th><td>{stats.expandedInstanceCount}</td></tr>
            <tr><th>需要保存的返回记录条数</th><td>{stats.returnRecordCount}</td></tr>
            <tr><th>单条调用链并存帧上限（最大调用深度）</th><td>{stats.maxConcurrentFrames}</td></tr>
          </tbody>
        </table>
        {stats.perSubroutine.length > 0 && (
          <div className="stack" style={{ marginTop: 8 }}>
            {stats.perSubroutine.map((x) => (
              <div key={x.subroutineId} className="choice-item">
                <strong>{x.name}</strong>
                <span className="muted">
                  {' '}· {x.entries} 处入口 · 共享节点 {x.sceneCount} · 展开实例 {x.expandedNodes}（{x.entries}×{x.sceneCount}）
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card" style={{ marginTop: 14 }}>
        <h3>本作品的已发布快照（{mine.length}）</h3>
        {mine.length === 0 && <p className="muted">尚未发布。</p>}
        {mine.map((s) => {
          const dirty = s.contentHash !== draftHash;
          return (
            <div key={s.snapshotId} className="card" style={{ marginBottom: 10, background: '#fff' }}>
              <div className="flex-between">
                <div>
                  <strong>{s.title} · v{s.version}</strong>
                  <span className={`pill ${dirty ? 'warn' : 'ok'}`} style={{ marginLeft: 8 }}>
                    {dirty ? '草稿已改动，快照保持旧内容' : '与当前草稿内容一致'}
                  </span>
                </div>
                <button className="small-btn primary" style={{ flex: '0 0 auto' }} onClick={() => onPlay(s.snapshotId)}>
                  玩家进入
                </button>
              </div>
              <div className="kv" style={{ marginTop: 8 }}>
                <span className="k">发布时间</span><span>{new Date(s.publishedAt).toLocaleString()}</span>
                <span className="k">快照 ID</span><span className="mono">{s.snapshotId}</span>
                <span className="k">内容哈希</span><span className="mono">{s.contentHash}</span>
                <span className="k">规模</span><span>{s.project.scenes.length} 场景 · {s.project.subroutines.length} 支线 · {s.project.items.length} 物品 · {s.project.flags.length} 标记 · 深度 {s.project.maxCallDepth}</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
