import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import App from './App';
import { __resetDatabaseForTests } from './db/storage';

beforeEach(async () => {
  await __resetDatabaseForTests();
});

describe('应用集成流程（示例《雾灯塔》）', () => {
  it('发布 → BFS/IDDFS 验证 4 步 → 玩家回放至结局 → 存档 → 改稿后验证标记过期', async () => {
    render(<App />);

    // 1. 首页载入示例
    fireEvent.click(screen.getByRole('button', { name: '载入示例《雾灯塔》' }));
    expect(await screen.findByRole('img', { name: '故事场景连线图' })).toBeTruthy();

    // 2. 发布快照（样例工程校验零错误）
    fireEvent.click(screen.getByRole('button', { name: '发布快照' }));
    expect(await screen.findByText(/已发布 v1 不可变快照/)).toBeTruthy();

    // 3. 进入验证页，先跑 BFS
    fireEvent.click(screen.getByRole('button', { name: '可达性验证' }));
    fireEvent.click(screen.getByRole('button', { name: '开始验证搜索' }));
    expect(await screen.findByText('可达 · 最少 4 步')).toBeTruthy();
    expect(screen.getByText('BFS')).toBeTruthy();
    expect(screen.getByText(/累计展开状态数/)).toBeTruthy();
    expect(screen.getByText(/峰值同时保存状态数/)).toBeTruthy();
    // 路线见证恰有 4 步
    expect(screen.getAllByText(/^第 \d 步$/)).toHaveLength(4);

    // 4. 切换 IDDFS 重跑：同样 4 步，并展示逐轮展开
    fireEvent.click(screen.getByRole('button', { name: 'IDDFS 逐深加深' }));
    fireEvent.click(screen.getByRole('button', { name: '开始验证搜索' }));
    expect(await screen.findByText('可达 · 最少 4 步')).toBeTruthy();
    expect(screen.getByText('IDDFS 各深度轮次展开数')).toBeTruthy();

    // 5. 一键回放：跳到玩家视图并进入回放模式
    fireEvent.click(screen.getByRole('button', { name: /一键在玩家视图按快照回放/ }));
    expect(await screen.findByText('验证路线回放模式')).toBeTruthy();

    // 6. 逐步播放 4 次，每步都展示条件与效果
    for (let i = 1; i <= 4; i += 1) {
      const stepBtn = await screen.findByRole('button', { name: new RegExp(`回放第 ${i} 步`) });
      expect(within(stepBtn).getByText(/条件：/)).toBeTruthy();
      expect(within(stepBtn).getByText(/效果：/)).toBeTruthy();
      fireEvent.click(stepBtn);
    }
    expect(await screen.findByText('路线回放完毕，已到达验证的目标结局。')).toBeTruthy();
    // 结局场景不再提供可执行选择
    expect(screen.queryByRole('button', { name: /回放第/ })).toBeNull();
    expect(screen.getByText('结局场景不再提供可执行选择。可重新开始或读取存档。')).toBeTruthy();

    // 7. 保存进度：存档绑定快照与完整状态（含调用栈/局部变量）
    fireEvent.click(screen.getByRole('button', { name: '保存进度' }));
    expect(await screen.findByText(/进度已保存/)).toBeTruthy();
    expect(await screen.findByText('可读取')).toBeTruthy();

    // 8. 验证中改稿：重跑搜索后修改草稿，回到验证页应提示结果过期
    fireEvent.click(screen.getByRole('button', { name: '可达性验证' }));
    fireEvent.click(await screen.findByRole('button', { name: '开始验证搜索' }));
    await screen.findByText('可达 · 最少 4 步');
    fireEvent.click(screen.getByRole('button', { name: '编辑' }));
    const titleInput = screen.getByRole('textbox', { name: '作品标题' });
    fireEvent.change(titleInput, { target: { value: '雾灯塔（修订稿）' } });
    fireEvent.click(screen.getByRole('button', { name: '可达性验证' }));
    expect(await screen.findByText(/草稿在本次搜索之后被修改过/)).toBeTruthy();
  }, 30000);

  it('草稿与已发布作品隔离：发布后改草稿，玩家仍进入旧快照', async () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: '载入示例《雾灯塔》' }));
    await screen.findByRole('img', { name: '故事场景连线图' });
    fireEvent.click(screen.getByRole('button', { name: '发布快照' }));
    await screen.findByText(/已发布 v1 不可变快照/);

    // 玩家进入快照
    fireEvent.click(screen.getByRole('button', { name: '玩家试玩' }));
    fireEvent.click(await screen.findByRole('button', { name: '进入' }));
    expect(await screen.findByTestId('player-scene-title')).toBeTruthy();
    expect(screen.getByTestId('player-scene-title').textContent).toContain('雾锁村口');

    // 回编辑页改草稿标题并再次发布 v2
    fireEvent.click(screen.getByRole('button', { name: '编辑' }));
    fireEvent.change(screen.getByRole('textbox', { name: '作品标题' }), { target: { value: '全新书名' } });
    fireEvent.click(screen.getByRole('button', { name: '发布快照' }));
    await screen.findByText(/已发布 v2 不可变快照/);

    // 发布页显示 v1 快照内容保持旧标题
    fireEvent.click(screen.getByRole('button', { name: /发布与作品/ }));
    const publishPanel = await screen.findByText('本作品的已发布快照（2）');
    expect(publishPanel).toBeTruthy();
    expect(screen.getByText('草稿已改动，快照保持旧内容')).toBeTruthy();

    // 玩家视图的 v1 快照仍可正常游戏（存档绑定不串快照）
    fireEvent.click(screen.getByRole('button', { name: '玩家试玩' }));
    await waitFor(() =>
      expect(screen.getByTestId('player-scene-title').textContent).toContain('雾锁村口'),
    );
  }, 30000);

  it('支线端到端：村口进入问路→查看局部变量与调用链→返回本次来处', async () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: '载入示例《雾灯塔》' }));
    await screen.findByRole('img', { name: '故事场景连线图' });
    fireEvent.click(screen.getByRole('button', { name: '发布快照' }));
    await screen.findByText(/已发布 v1 不可变快照/);

    // 作者界面的支线页同时展示共享定义与调用链统计（2 处入口复用同一支线）
    fireEvent.click(screen.getByRole('button', { name: /支线与调用/ }));
    expect(await screen.findByText('2 处入口')).toBeTruthy();

    // 玩家进入快照，从村口这个入口调用问路支线
    fireEvent.click(screen.getByRole('button', { name: '玩家试玩' }));
    fireEvent.click(await screen.findByRole('button', { name: '进入' }));
    await screen.findByTestId('player-scene-title');
    fireEvent.click(screen.getByRole('button', { name: /向村口老人问路/ }));

    // 进入支线：标题带层信息，侧栏调用链深度 1，局部整数初值 0
    expect(await screen.findByText(/支线：问路对话（第 1 层）/)).toBeTruthy();
    expect(screen.getByText(/调用链（深度 1 \/ 8）/)).toBeTruthy();
    expect(screen.getByTestId('local-ask_times').textContent).toContain('0');

    // 追问一次，局部整数 +1
    fireEvent.click(screen.getByRole('button', { name: /再追问一个细节/ }));
    expect(screen.getByTestId('local-ask_times').textContent).toContain('1');
    fireEvent.click(screen.getByRole('button', { name: /回到搭话处/ }));

    // 走到道别并选择“返回本次来处”
    fireEvent.click(screen.getByRole('button', { name: /道谢，准备离开/ }));
    fireEvent.click(screen.getByRole('button', { name: /返回本次来处/ }));

    // 精确回到村口这个入口，调用栈清空
    await waitFor(() =>
      expect(screen.getByTestId('player-scene-title').textContent).toContain('雾锁村口'),
    );
    expect(screen.getByText(/调用链（深度 0 \/ 8）/)).toBeTruthy();
    expect(screen.getByText('当前在主线，没有进行中的支线调用。')).toBeTruthy();
  }, 30000);
});
