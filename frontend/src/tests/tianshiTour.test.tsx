import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TianshiTour } from '../components/tianshi/TianshiTour';
import { TIANSHI_TOUR_STEPS } from '../components/tianshi/tourSteps';
import {
  readTourRecord,
  tourIdentityKey,
  writeTourRecord,
} from '../components/tianshi/tourStorage';

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('tianshi tour storage', () => {
  it('按身份分开记录：换一个账号登录，该账号的首次引导记录是空的', () => {
    const guest = tourIdentityKey(null);
    const userA = tourIdentityKey('account-a');
    const userB = tourIdentityKey('account-b');
    expect(guest).toBe('guest');
    expect(userA).not.toBe(userB);
    // 账号 id 只以不可逆摘要入键名，不在本地键里出现原始标识
    expect(userA).not.toContain('account-a');

    writeTourRecord(guest, { autoSeen: true, lastStep: 4, completed: false });
    expect(readTourRecord(guest)).toMatchObject({ autoSeen: true, lastStep: 4, completed: false });
    expect(readTourRecord(userA)).toBeNull();
  });

  it('写入是合并语义：只改 lastStep 不会清掉 autoSeen / completed', () => {
    const identity = tourIdentityKey('u-1');
    writeTourRecord(identity, { autoSeen: true, lastStep: 0, completed: false });
    writeTourRecord(identity, { lastStep: 6 });
    expect(readTourRecord(identity)).toMatchObject({ autoSeen: true, lastStep: 6, completed: false });
    writeTourRecord(identity, { completed: true });
    expect(readTourRecord(identity)).toMatchObject({ autoSeen: true, lastStep: 6, completed: true });
  });

  it('LocalStorage 内容是坏 JSON 时按没有记录处理，而不是抛错', () => {
    const identity = tourIdentityKey('u-2');
    window.localStorage.setItem(`tianshi.tour.v1:${identity}`, '{bad');
    expect(readTourRecord(identity)).toBeNull();
  });
});

describe('tianshi tour steps', () => {
  it('步骤 id 唯一，且每一步都给了卷签（tab）', () => {
    const ids = TIANSHI_TOUR_STEPS.map((step) => step.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const step of TIANSHI_TOUR_STEPS) {
      expect(step.title.length).toBeGreaterThan(0);
      expect(step.body.length).toBeGreaterThan(10);
      expect(step.tab).toBeDefined();
    }
  });

  it('引导覆盖关键功能：观天象、试所学、补学识与补救动画/追问/理解回填', () => {
    const targets = new Set(TIANSHI_TOUR_STEPS.map((step) => step.target));
    for (const expected of [
      'hero-title',
      'volume-tabs',
      'almanac-table',
      'date-picker',
      'today-panel',
      'stage-tabs',
      'stage-animation',
      'term-calendar',
      'quiz-modes',
      'quiz-rules',
      'learn-library',
      'remedy-animation',
      'remedy-ask',
      'remedy-explain',
      'tour-reopen',
    ]) {
      expect(targets.has(expected)).toBe(true);
    }
  });
});

describe('TianshiTour overlay', () => {
  it('渲染第一步，并可「下一步 → 上一步」切换；最后一步按钮是「完成引导」', () => {
    const onClose = vi.fn();
    render(<TianshiTour onClose={onClose} />);
    expect(screen.getByText(TIANSHI_TOUR_STEPS[0].title)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /下一步/ }));
    expect(screen.getByText(TIANSHI_TOUR_STEPS[1].title)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /上一步/ }));
    expect(screen.getByText(TIANSHI_TOUR_STEPS[0].title)).toBeInTheDocument();
  });

  it('从 initialIndex 打开时直接落在指定步骤（二次打开接着上次的步骤）', () => {
    render(<TianshiTour onClose={vi.fn()} initialIndex={5} />);
    expect(screen.getByText(TIANSHI_TOUR_STEPS[5].title)).toBeInTheDocument();
    expect(screen.getByText(/新手引导 · 6 \/ /)).toBeInTheDocument();
  });

  it('点「跳过引导」以 completed=false 关闭；走到最后一步点「完成引导」以 completed=true 关闭', () => {
    const onClose = vi.fn();
    const { unmount } = render(<TianshiTour onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: '跳过引导' }));
    expect(onClose).toHaveBeenCalledWith(false);
    unmount();

    const lastOnClose = vi.fn();
    render(<TianshiTour onClose={lastOnClose} initialIndex={TIANSHI_TOUR_STEPS.length - 1} />);
    fireEvent.click(screen.getByRole('button', { name: '完成引导' }));
    expect(lastOnClose).toHaveBeenCalledWith(true);
  });

  it('每切到一步都会通知页面 onStepChange', () => {
    const onStepChange = vi.fn();
    render(<TianshiTour onClose={vi.fn()} onStepChange={onStepChange} initialIndex={1} />);
    const lastCall = onStepChange.mock.calls[onStepChange.mock.calls.length - 1];
    expect(lastCall[0].id).toBe(TIANSHI_TOUR_STEPS[1].id);
    expect(lastCall[1]).toBe(1);
  });

  it('拖动标题栏可把卡片挪到新位置，换一步后回到自动摆位', () => {
    render(<TianshiTour onClose={vi.fn()} />);
    const dialog = screen.getByRole('dialog');
    expect(dialog.style.left).toBe('50%');

    const handle = screen.getByTitle('拖动卡片可挪开遮挡内容的位置');
    fireEvent.pointerDown(handle, { pointerId: 1, clientX: 200, clientY: 200 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 260, clientY: 240 });
    fireEvent.pointerUp(handle, { pointerId: 1, clientX: 260, clientY: 240 });

    expect(dialog.style.left).not.toBe('50%');
    expect(dialog.style.top).not.toBe('50%');

    fireEvent.click(screen.getByRole('button', { name: /下一步/ }));
    expect(dialog.style.left).toBe('50%');
  });
});
